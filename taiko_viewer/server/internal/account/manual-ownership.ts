import { createError } from "h3";

export const normalizeManualIdentityKey = (value: unknown) => {
  const identityKey = String(value || "").trim();
  if (!identityKey || identityKey.length > 191 || !identityKey.includes(":")) {
    throw createError({ statusCode: 400, statusMessage: "身份标识无效" });
  }
  return identityKey;
};
