import type { identity } from "../../infrastructure/da2/identity.ts";
import type { H3Event } from "h3";
import { setCookie } from "h3";
import { createSessionToken, SESSION_COOKIE_NAME, SESSION_TTL_MS, getSecureCookieFlag, toIso } from "../../internal/account/shared";

/** Shared issuance for password and external login; supports atomic account creation. */
export async function createAccountSession(db: typeof identity, userId: number, passwordHash?: string) {
  const sessionToken = createSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  if (!passwordHash) throw Error("Account proof required");
  await db.issue(sessionToken,userId,expiresAt,passwordHash);
  return { sessionToken, expiresAt: toIso(expiresAt) };
}

export function setAccountSessionCookie(event: H3Event, session: { sessionToken: string; expiresAt: string }) {
  setCookie(event, SESSION_COOKIE_NAME, session.sessionToken, {
    httpOnly: true, sameSite: "lax", secure: getSecureCookieFlag(event), path: "/", expires: new Date(session.expiresAt)
  });
}
