import type { H3Event } from "h3";
import { checkHirobaRate, hirobaCard, temporaryDonderName } from "../../internal/account/hiroba-binding.ts";
import { verifyHirobaName } from "../../infrastructure/da2/principal-proxy.ts";
import { prepareHirobaVerification, prepareViewerBindingVerification, confirmViewerBindingVerification } from "../../infrastructure/da2/binding-verification.ts";
import { removeViewerBinding, switchViewerBinding } from "../../services/account/binding-lifecycle";
import { profileSnapshot } from "../../infrastructure/da2/profile.ts";
import { createError } from "h3";
import {
  extractBindTitleInfo,
  fetchBindPlayerProfile,
  normalizeTaikoId,
  sanitizeBinding,
  BIND_VERIFY_TTL_MS,
  readSessionTokenFromEvent,
  ensureNonEmpty
} from "../../internal/account/shared";

export const listBindings = async (userId: number) => {
  const snapshot = await profileSnapshot(userId);
  if (!snapshot) throw createError({ statusCode: 404, statusMessage: "用户不存在" });
  return snapshot.bindings.map(sanitizeBinding);
};

const readBindingTitle = async (taikoId: string) => extractBindTitleInfo(await fetchBindPlayerProfile(taikoId));

export const startBindingVerification = async (event: H3Event, userId: number, taikoIdInput: unknown, source: unknown = "wahlap") => {
  if (source === "hiroba") {
    checkHirobaRate(event, userId);
    return prepareHirobaVerification(userId, hirobaCard(taikoIdInput), temporaryDonderName(), BIND_VERIFY_TTL_MS);
  }
  if (source !== "wahlap") throw createError({ statusCode: 400, statusMessage: "hiroba-provider-conflict" });
  const taikoId = normalizeTaikoId(taikoIdInput);
  ensureNonEmpty(taikoId, "请输入鼓众广场 ID");
  if (!/^[0-9]{1,25}$/.test(taikoId)) {
    const profile = await fetchBindPlayerProfile(taikoId, true);
    return prepareViewerBindingVerification(userId, String(profile.userid), async () => extractBindTitleInfo(profile), BIND_VERIFY_TTL_MS);
  }
  return prepareViewerBindingVerification(userId, taikoId, readBindingTitle, BIND_VERIFY_TTL_MS);
};

export const confirmBindingVerification = (event: H3Event, userId: number, taikoIdInput: unknown, verificationId?: unknown) => {
  const taikoId = normalizeTaikoId(taikoIdInput);
  ensureNonEmpty(taikoId, "请输入鼓众广场 ID");
  return confirmViewerBindingVerification(userId, taikoId, readBindingTitle, verificationId, (card, id) => {
    checkHirobaRate(event, userId);
    return verifyHirobaName(userId, readSessionTokenFromEvent(event), card, id);
  });
};

export const switchCurrentBinding = (userId: number, bindingIdInput: unknown) =>
  switchViewerBinding(userId, bindingIdInput);

export const removeBinding = (userId: number, bindingIdInput: unknown, forceInput?: unknown) =>
  removeViewerBinding(userId, bindingIdInput, forceInput);
