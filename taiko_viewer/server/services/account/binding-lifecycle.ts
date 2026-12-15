import { createError } from "h3";
import { removeOrdinaryBinding } from "../../infrastructure/da2/binding-verification.ts";
import { switchBinding } from "../../infrastructure/da2/binding-write.ts";

function ids(userId: number, bindingIdInput: unknown) {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw createError({ statusCode: 403, statusMessage: "账号归属无效" });
  const bindingId = typeof bindingIdInput === "number" || typeof bindingIdInput === "string" ? Number(bindingIdInput) : NaN;
  if (!Number.isSafeInteger(bindingId) || bindingId <= 0) throw createError({ statusCode: 400, statusMessage: "绑定记录无效" });
  return bindingId;
}

export function removeViewerBinding(userId: number, bindingIdInput: unknown, forceInput?: unknown) {
  return removeOrdinaryBinding(userId, ids(userId, bindingIdInput), forceInput);
}

export function switchViewerBinding(userId: number, bindingIdInput: unknown) {
  return switchBinding(userId, ids(userId, bindingIdInput));
}
