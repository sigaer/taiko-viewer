import { createError, getCookie, getHeader, getRequestURL, readBody, setHeader, type H3Event } from "h3";
import { ratingConsent } from "../../infrastructure/da2/ourtaiko-rating.ts";
import { oidcProvider } from "../oidc/config.ts";

export async function accountRatingConsent(event: H3Event) {
  setHeader(event, "cache-control", "no-store");
  const token = getCookie(event, "stv_session");
  if (!token || !/^[a-f0-9]{64}$/.test(token) || getHeader(event, "authorization") !== undefined)
    throw createError({ statusCode: 401, statusMessage: "Browser session required" });
  const provider = oidcProvider("ourtaiko");
  if (event.method === "GET") return ratingConsent(provider, token);
  const origin = getHeader(event, "origin");
  const site = getHeader(event, "sec-fetch-site");
  if (!origin || origin !== new URL(provider.redirectUri).origin || origin !== getRequestURL(event).origin ||
      (site && site !== "same-origin"))
    throw createError({ statusCode: 403, statusMessage: "Invalid origin" });
  const invalid = () => createError({ statusCode: 400, statusMessage: "Invalid consent request" });
  if (!/^application\/json(?:\s*;|$)/i.test(getHeader(event, "content-type") || "")) throw invalid();
  const body = await readBody(event, { strict: true });
  if (event.method !== "POST" || !body || typeof body.enabled !== "boolean" ||
      typeof body.revision !== "string" || !/^[0-9a-f]{64}$/.test(body.revision) || Object.keys(body).length !== 2)
    throw invalid();
  return ratingConsent(provider, token, body);
}
