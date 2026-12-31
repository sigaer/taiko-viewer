import { recordDailyActivity } from "../../services/user-activity/daily-activity.ts";
import { product } from "../../infrastructure/da2/product.ts";
import { createAccountSession, setAccountSessionCookie } from "./session";
import type { H3Event } from "h3";
import { createError, deleteCookie } from "h3";
import { sendVerification, registerVerified, resetVerified } from "../../infrastructure/da2/account-auth.ts";
import { identity } from "../../infrastructure/da2/identity.ts";
import {
  type AccountRow,
  createCode,
  EMAIL_CODE_TTL_MS,
  ensureNonEmpty,
  ensureValidEmail,
  getPasswordHash,
  normalizeEmail,
  normalizeUsername,
  readSessionTokenFromEvent,
  sanitizePublicUser,
  sendMailCode,
  SESSION_COOKIE_NAME,
  sha256,
  verifyPasswordHash
} from "../../internal/account/shared";

const createAndSetSession = async (event: H3Event, user: AccountRow) => {
  const session = await createAccountSession(identity, user.id, user.password_hash);
  setAccountSessionCookie(event, session);
  return session;
};

const sendCode = async (emailInput: unknown, purpose: "register" | "reset", locale: string) => {
  const email = normalizeEmail(emailInput);
  ensureNonEmpty(email, "请输入邮箱");
  ensureValidEmail(email);
  const code = createCode();
  return sendVerification(email, purpose, sha256(code), new Date(Date.now() + EMAIL_CODE_TTL_MS),
    () => sendMailCode(email, code, purpose, locale));
};

export const sendRegisterCode = (email: unknown, locale = "zh") => sendCode(email, "register", locale);
export const sendPasswordResetCode = (email: unknown, locale = "zh") => sendCode(email, "reset", locale);

export const registerAccount = async (payload: { username: unknown; email: unknown; password: unknown; code: unknown }) => {
  const username = normalizeUsername(payload.username);
  const email = normalizeEmail(payload.email);
  const password = String(payload.password || "");
  const code = String(payload.code || "").trim();

  ensureNonEmpty(username, "请输入用户名");
  ensureNonEmpty(email, "请输入邮箱");
  ensureValidEmail(email);
  ensureNonEmpty(password, "请输入密码");
  ensureNonEmpty(code, "请输入验证码");
  if (username.length > 64) {
    throw createError({ statusCode: 400, statusMessage: "用户名过长" });
  }
  if (password.length < 6) {
    throw createError({ statusCode: 400, statusMessage: "密码至少需要 6 位" });
  }

  return registerVerified(username, email, sha256(code), await getPasswordHash(password));
};

export const loginAccount = async (event: H3Event, payload: { identifier: unknown; password: unknown }) => {
  const identifier = String(payload.identifier || "").trim();
  const password = String(payload.password || "");
  ensureNonEmpty(identifier, "请输入用户名或邮箱");
  ensureNonEmpty(password, "请输入密码");

  const user = await identity.passwordAccount(identifier, normalizeEmail(identifier));
  if (!user || !(await verifyPasswordHash(password, user.password_hash))) {
    throw createError({ statusCode: 401, statusMessage: "用户名或密码错误" });
  }

  const session = await createAndSetSession(event, user);
  return {
    user: sanitizePublicUser(user),
    ...session
  };
};

export const logoutAccount = async (event: H3Event) => {
  const token = readSessionTokenFromEvent(event);
  if (token) await identity.revoke(token);
  deleteCookie(event, SESSION_COOKIE_NAME, { path: "/" });
  return { ok: true };
};

export const resetPassword = async (payload: { email: unknown; code: unknown; password: unknown }) => {
  const email = normalizeEmail(payload.email);
  const code = String(payload.code || "").trim();
  const password = String(payload.password || "");
  ensureNonEmpty(email, "请输入邮箱");
  ensureValidEmail(email);
  ensureNonEmpty(code, "请输入验证码");
  ensureNonEmpty(password, "请输入新密码");
  if (password.length < 6) {
    throw createError({ statusCode: 400, statusMessage: "密码至少需要 6 位" });
  }

  return resetVerified(email, sha256(code), await getPasswordHash(password));
};

export const getAccountUserFromEvent = async (event: H3Event) => {
  const token = readSessionTokenFromEvent(event);
  if (!token) {
    return null;
  }
  const row = await identity.session(token);
  if (!row) deleteCookie(event, SESSION_COOKIE_NAME, { path: "/" });
  else await recordDailyActivity(product, row.id);
  return row;
};

export const requireAccountUser = async (event: H3Event) => {
  const user = await getAccountUserFromEvent(event);
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: "请先登录" });
  }
  return user;
};

export const getCurrentAccountSummary = async (event: H3Event) => {
  const user = await getAccountUserFromEvent(event);
  return user ? sanitizePublicUser(user) : null;
};
