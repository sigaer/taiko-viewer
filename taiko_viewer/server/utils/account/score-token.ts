import { tokenAction } from "../../infrastructure/da2/account-channel";
import { readSessionTokenFromEvent } from "../../internal/account/shared";
import { captureAccountSyncOwner } from "../../services/account/sync-authority";
import type { H3Event } from "h3";
import { createError } from "h3";
import { requireAccountUser } from "./auth";

export const manageAccountScoreToken = async (event: H3Event, body: Record<string, unknown>) => {
  const user = await requireAccountUser(event);
  const action = String(body?.action || "").trim().toLowerCase();
  if (action !== "issue" && action !== "revoke") {
    throw createError({ statusCode: 400, statusMessage: "不支持的 token 管理操作" });
  }
  const { binding } = await captureAccountSyncOwner(user.id);
  if (body.profileId !== undefined && body.profileId !== String(binding.id))
    throw createError({ statusCode: 409, statusMessage: "profile-changed" });
  return tokenAction(binding, readSessionTokenFromEvent(event), action);
};
