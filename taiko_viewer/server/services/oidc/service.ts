import {completeLink} from '../../infrastructure/da2/oidc-link';
import { createHash, randomBytes } from "node:crypto";
import type { H3Event } from "h3";
import { createError, deleteCookie, getCookie, getHeader, getRouterParam, readBody, sendRedirect, setCookie, setHeader } from "h3";
import { getAccountUserFromEvent, requireAccountUser } from "../../utils/account/auth";
import { createAccountSession, setAccountSessionCookie } from "../../utils/account/session";
import { SESSION_COOKIE_NAME, sha256 } from "../../internal/account/shared";
import { oidcProvider, oidcProviders, safeOidcReturnPath, type OidcProvider } from "./config";
import { client, discoverOidc } from "./protocol";
import { type AccountEmailProfile, profileFromIdToken } from "./account-profile";
import { assertOurTaikoSubject, lookupOurTaikoProfile, OurTaikoProfileError } from "./ourtaiko-profile";

import { OidcFailure, type Transaction } from "./transaction";
import { identity as pgIdentity } from "../../infrastructure/da2/identity";
import * as pgOidc from "../../infrastructure/da2/oidc-login";
const cookieName = (id: string) => `stv_oidc_${id}`;
const recoveryCookie = "stv_oidc_recovery";
const recoveryCookieOptions = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/api/account/oidc", maxAge: 600 };
// This is a short-lived hint in the existing transaction table, never a login
// credential or a second identity mapping. Confirmation requires fresh OIDC.
async function readRecovery(event: H3Event, provider: OidcProvider) {
  const raw = getCookie(event, recoveryCookie) || "";
  const [state, browser, ...extra] = raw.split(".");
  if (extra.length || !/^[A-Za-z0-9_-]{20,128}$/.test(state || "") || !/^[a-f0-9]{64}$/.test(browser || "")) return null;
  return pgOidc.match(sha256(state),sha256(browser),provider.id,fingerprint(provider),true);
}
async function exactSessionUser(event: H3Event) {
  return (await pgIdentity.browser(getCookie(event,SESSION_COOKIE_NAME)||""))?.subject;
}
const fingerprint = (provider: OidcProvider) => sha256(JSON.stringify(provider));
const noStore = (event: H3Event) => {
  setHeader(event, "cache-control", "no-store");
  setHeader(event, "referrer-policy", "no-referrer");
};

export async function listOidcProviders(event: H3Event) {
  noStore(event);
  return { providers: oidcProviders().map(({ id, label }) => ({ id, label })) };
}

export async function oidcBindingStatus(event: H3Event) {
  noStore(event);
  const providers = oidcProviders();
  if (!providers.length) return { providers: [] };
  const user = await requireAccountUser(event);

  const rows = await pgOidc.links(user.id);
  const ourtaiko = providers.find(p => p.id === "ourtaiko");
  const recovery = ourtaiko ? await readRecovery(event, ourtaiko) : null;
  const recoveryMatches = recovery && await exactSessionUser(event) === recovery.recovery_external_id;
  return { providers: providers.map(({ id, label, issuer, clientId, remoteLinkEnabled }) => {
    const row = rows.find(r => r.issuer.toString("utf8") === issuer);
    const changed = row?.service_id && row.service_id !== clientId;
    return { id, label, recoveryAvailable: id === "ourtaiko" && Boolean(recoveryMatches), recoveryConflict: id === "ourtaiko" && Boolean(recovery && !recoveryMatches), linked: row?.status === "active", remoteLinkEnabled,
      remoteLinkStatus: changed ? "failed" : row?.remote_link_status || "not_requested",
      remoteLinkError: changed ? "application_changed" : row?.error_code || null,
      remoteLinkUnknown: row?.outcome === "unknown" || (row?.outcome === "pending" && Boolean(row.lease_expired)) };
  }) };
}

export async function startOidc(event: H3Event) {
  noStore(event);
  const provider = oidcProvider(getRouterParam(event, "provider") || "");
  // A top-level GET callback is permitted by SameSite=Lax; starts must be an
  // explicit same-origin POST to prevent a cross-site account binding prompt.
  if (getHeader(event, "origin") !== new URL(provider.redirectUri).origin) throw createError({ statusCode: 403, statusMessage: "Invalid origin" });
  const body = await readBody(event);
  if (body?.purpose !== "login" && body?.purpose !== "link") throw createError({ statusCode: 400, statusMessage: "Invalid purpose" });
  const user = body.purpose === "link" ? await requireAccountUser(event) : await getAccountUserFromEvent(event);
  // Browser round trips deliberately use only the existing HttpOnly session cookie.
  const session = user ? getCookie(event, SESSION_COOKIE_NAME) || "" : "";
  if (user && !session) throw createError({ statusCode: 401, statusMessage: "Browser session required" });

  const recovery = body.recover === true && provider.id === "ourtaiko" && body.purpose === "link" ? await readRecovery(event, provider) : null;
  if (body.recover === true && (!recovery || !provider.remoteLinkEnabled || await exactSessionUser(event) !== recovery.recovery_external_id))
    throw createError({ statusCode: 409, statusMessage: "Account confirmation unavailable; sign in to the original Viewer account" });
  let config: Awaited<ReturnType<typeof discoverOidc>>;
  try { config = await discoverOidc(provider); } catch { throw createError({ statusCode: 503, statusMessage: "External login unavailable" }); }
  const state = client.randomState(), nonce = client.randomNonce(), verifier = client.randomPKCECodeVerifier();
  const browser = randomBytes(32).toString("hex");
  const locale = body.locale === "ja" ? "ja" : "zh";
  const returnPath = safeOidcReturnPath(body.redirect, locale === "ja" ? "/ja/account/profile" : "/account/profile");
  const url = client.buildAuthorizationUrl(config, {
    response_type: "code", response_mode: "query", redirect_uri: provider.redirectUri, scope: provider.scopes.join(" "),
    state, nonce, code_challenge: await client.calculatePKCECodeChallenge(verifier), code_challenge_method: "S256",
    ...(body.purpose === "link" ? { prompt: "select_account" } : {})
  });
  await pgOidc.start({state_hash:sha256(state),browser_hash:sha256(browser),provider_id:provider.id,
    config_hash:fingerprint(provider),nonce,verifier,purpose:body.purpose,target_user_id:user?.id||null,
    session_hash:session?sha256(session):null,return_path:returnPath,locale,
    recovery_subject:recovery?.recovery_subject||null,recovery_external_id:recovery?.recovery_external_id||null});
  setCookie(event, cookieName(provider.id), browser, { httpOnly: true, secure: true, sameSite: "lax", path: `/api/account/oidc/${provider.id}`, maxAge: 600 });
  return { authorizationUrl: url.href };
}

async function finishIdentity(event: H3Event, provider: OidcProvider, tx: Transaction, sub: string, profile: AccountEmailProfile | null) {
  if (fingerprint(oidcProvider(provider.id)) !== tx.config_hash) throw new OidcFailure("invalid_transaction");
  return pgOidc.finish(provider,tx,getCookie(event,SESSION_COOKIE_NAME)||"",sub,profile);
}

export async function callbackOidc(event: H3Event) {
  noStore(event);
  // Disabled/unknown providers fail before DB access or any account/session changes.
  const provider = oidcProvider(getRouterParam(event, "provider") || "");
  let tx: Transaction | undefined;
  let issuedSession: Awaited<ReturnType<typeof createAccountSession>> | undefined;
  try {

    const incoming = new URL(event.node.req.url || "", new URL(provider.redirectUri).origin);
    const state = incoming.searchParams.get("state") || "";
    const browser = getCookie(event, cookieName(provider.id)) || "";
    if (!/^[A-Za-z0-9_-]{20,128}$/.test(state) || !/^[a-f0-9]{64}$/.test(browser) || [...incoming.searchParams.keys()].some(k => incoming.searchParams.getAll(k).length !== 1)) throw new OidcFailure("invalid_transaction");

    const session = getCookie(event,SESSION_COOKIE_NAME)||"";
    tx=await pgOidc.match(sha256(state),sha256(browser),provider.id,fingerprint(provider))||undefined;
    if (!tx) throw new OidcFailure("invalid_transaction");
    deleteCookie(event, cookieName(provider.id), { secure: true, httpOnly: true, sameSite: "lax", path: `/api/account/oidc/${provider.id}` });
    // Check before contacting the provider, and recheck under a session row lock
    // inside the final commit to reject logout/account switch during exchange.
    await pgOidc.check(tx,session);
    const config = await discoverOidc(provider);
    const currentUrl = new URL(provider.redirectUri);
    currentUrl.search = incoming.search;
    const tokens = await client.authorizationCodeGrant(config, currentUrl, {
      pkceCodeVerifier: tx.verifier, expectedState: state, expectedNonce: tx.nonce, idTokenExpected: true
    });
    const claims = tokens.claims();
    if (!claims) throw new OidcFailure("provider_unavailable");
    // These optional token-endpoint hashes are not mandatory in pure code flow.
    // When present, verify them against the actual code/access token. All allowed
    // signing algorithms use SHA-256; signature validation remains in the library.
    for (const [claim, value] of [["c_hash", incoming.searchParams.get("code")], ["at_hash", tokens.access_token]] as const) {
      if (claims[claim] !== undefined && (typeof value !== "string" || claims[claim] !== createHash("sha256").update(value).digest().subarray(0, 16).toString("base64url"))) throw new OidcFailure("provider_unavailable");
    }
    if (claims.azp !== undefined && claims.azp !== provider.clientId) throw new OidcFailure("provider_unavailable");
    const sub = claims.sub;
    if (typeof sub !== "string" || !/^[\x00-\x7f]{1,255}$/.test(sub)) throw new OidcFailure("provider_unavailable");
    let profile: AccountEmailProfile | null;
    if (provider.id === "ourtaiko") {
      assertOurTaikoSubject(sub);
      // Protocol 0.1 §5.1: established identities log in without another lookup.
      // This is a read-only preflight, outside the final write transaction. If
      // that identity disappears, the final transaction cannot create without a profile.
      const [existing] = tx.purpose === "login"
        ? [await pgOidc.existing(provider.issuer,sub)]
        : [[]];
      profile = existing.length ? null : await lookupOurTaikoProfile(provider, sub, true);
    } else profile = profileFromIdToken(claims);
    if (tx.purpose === "login" && profile?.externalId) {
      // Preserve only the verified subject and conflict hint. No OAuth tokens.
      await pgOidc.recoveryHint(tx.state_hash,sub,profile.externalId);
      setCookie(event, recoveryCookie, `${state}.${browser}`, recoveryCookieOptions);
      throw new OidcFailure("existing_viewer_required");
    }
    const identity = await finishIdentity(event, provider, tx, sub, profile);
    issuedSession = identity.newSession;
    const assertConfig = () => {
      if (fingerprint(oidcProvider(provider.id)) !== tx!.config_hash) throw new OidcFailure("invalid_transaction");
      return session;
    };
    const remoteStatus = await completeLink(provider,identity.userId,sub,tx,assertConfig);
    // Remote HTTP never controls the target account or changes local identity.
    // Do not deliver a newly issued Session after logout during that request.
    await pgOidc.check(tx,assertConfig(),issuedSession?.sessionToken,identity.userId);
    if (issuedSession) setAccountSessionCookie(event, issuedSession);
    issuedSession = undefined;
    if (tx.purpose === "link") deleteCookie(event, recoveryCookie, recoveryCookieOptions);
    // Access/refresh/ID tokens are request-local only and never persisted or returned.
    return sendRedirect(event, provider.remoteLinkEnabled && remoteStatus !== "linked"
      ? `${tx.locale === "ja" ? "/ja" : ""}/account/profile` : safeOidcReturnPath(tx.return_path), 303);
  } catch (error) {
    if (issuedSession) await pgIdentity.revoke(issuedSession.sessionToken).catch(()=>{});
    // Deliberately do not log protocol errors: providers can embed codes/tokens.
    const code = error instanceof OidcFailure || error instanceof OurTaikoProfileError ? error.code : "provider_unavailable";
    if (error instanceof OurTaikoProfileError && error.retryAfter !== undefined) setHeader(event, "retry-after", String(error.retryAfter));
    const prefix = (tx?.locale || getCookie(event, "viewer_locale")) === "ja" ? "/ja" : "";
    const target = tx?.purpose === "link" ? "/account/profile" : "/account/login";
    return sendRedirect(event, `${prefix}${target}?oidc_error=${code}${code === "existing_viewer_required" ? "&redirect=" + encodeURIComponent(prefix + "/account/profile") : ""}`, 303);
  }
}
