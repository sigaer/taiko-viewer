import { createHash, randomUUID } from "node:crypto";
import { createError } from "h3";
import { identity } from "../../infrastructure/da2/identity.ts";
import type { BindingRow } from "../../internal/account/binding-read.ts";
import { assertBindingIdentity, captureBindingIdentity } from "../../internal/account/binding-identity.ts";
import { MANUAL_SOURCE_ID, sourceLifecycleFailure } from "../../internal/account/source-lifecycle.ts";
import type { SyncWorkerRequest } from "../../infrastructure/da2/sync-worker.ts";
import { PublicationUnavailableError } from "../../infrastructure/taiko-publication/client.ts";
import { syncOnce } from "../../infrastructure/da2/sync.ts";
import { SYNC_COOLDOWN_MS } from "../../internal/account/shared";
import { requiresBindingReverification } from "../../internal/account/legacy-binding.ts";

export const canManageExternalScoreToken = (binding: BindingRow | null) => Boolean(binding &&
  ["wahlap", "hiroba"].includes(binding.source) && !binding.manual_account_id &&
  !MANUAL_SOURCE_ID.test(binding.taiko_id) && /^[0-9]{1,25}$/.test(binding.taiko_id));

export async function captureAccountSyncOwner(userId: number) {
  try {
    const binding = await identity.binding(userId);
    if (!binding) throw createError({ statusCode: 400, statusMessage: "请先绑定鼓众 ID 后再同步" });
    if (requiresBindingReverification(binding)) throw createError({ statusCode: 409,
      statusMessage: "请先前往账号资料重新验证鼓众 ID 或昵称" });
    if (binding.source === "manual" || binding.manual_account_id || MANUAL_SOURCE_ID.test(binding.taiko_id)) {
      throw createError({ statusCode: 400, statusMessage: "手动账号不关联外部平台，手录内容已经保存在中心，无需拉取同步" });
    }
    if (!/^[0-9]{1,25}$/.test(binding.taiko_id) || !["wahlap", "hiroba"].includes(binding.source)) throw new PublicationUnavailableError();
    return { binding };
  } catch (error) { throw sourceLifecycleFailure(error); }
}

export async function dispatchOwnedAccountSync(userId: number, binding: BindingRow, targetIds: string[],
    suppliedRequestId: unknown, credential: string, receiptOnly: boolean) {
  try {
    if (receiptOnly && !suppliedRequestId) throw createError({ statusCode: 400, statusMessage: "缺少同步请求标识" });
    const requestId = suppliedRequestId === undefined ? randomUUID().replaceAll("-", "") :
      typeof suppliedRequestId === "string" ? suppliedRequestId.trim().replaceAll("-", "") : "";
    if (!/^[a-f0-9]{32}$/.test(requestId)) throw createError({ statusCode: 400, statusMessage: "同步请求标识无效。" });
    const expected = captureBindingIdentity(binding);
    const requestBody = { version: 1, userId, binding: { id: String(expected.id), taiko_id: expected.taiko_id,
      source: expected.source, manual_account_id: expected.manual_account_id || null }, targetIds };
    const request: SyncWorkerRequest = { requestId, requestHash: createHash("sha256").update(JSON.stringify(requestBody)).digest("hex"),
      userId, binding: requestBody.binding, targetIds };
    assertBindingIdentity(expected, await identity.binding(userId));
    return await syncOnce(request, SYNC_COOLDOWN_MS, credential, receiptOnly);
  } catch (error) { throw sourceLifecycleFailure(error); }
}
