import { resolveViewerLocale } from '../locale.ts';
import { syncLogForDisplay, syncMessage } from '../../internal/i18n/sync.ts';
import { enrichAuthorizedCurrentTitle } from '../../services/account/profile-source.ts';
import { recoverHirobaLog } from '../../infrastructure/da2/sync.ts';
import { tokenAction, withWriteOwner } from '../../infrastructure/da2/account-channel.ts';
import { readSessionTokenFromEvent, type BindingRow } from '../../internal/account/shared.ts';
import { withDomainScoreWrite } from '../../services/taiko-domain/publication.ts';
import type { H3Event } from "h3";
import { createError } from "h3";
import {
  getLastSyncLogRow,
  getSyncCooldownState,
  insertSyncLog,
  loadSyncTargets,
  toPublicSyncLog,
  toPublicSyncTargets
} from "~/server/internal/account/sync";
import {
  getCurrentBindingRow,
  readUserdata,
  rebuildUserdataAchievement,
  sanitizeBinding,
  userdataFileExists,
  writeUserdataWithHistory
} from "~/server/internal/account/shared";
import { writeKinokoHistorySnapshots } from "~/server/internal/account/kinoko-history";
import { fetchKinokoHistory, fetchKinokoScores, mergeKinokoScores, assertKinokoCurrentTime } from "~/server/internal/account/kinoko-import";
import { requireAccountUser } from "./auth";
import { captureBindingIdentity, assertBindingIdentity } from "../../internal/account/binding-identity";
import { captureAccountSyncOwner, dispatchOwnedAccountSync, canManageExternalScoreToken } from "../../services/account/sync-authority.ts";

import { readGoalSnapshot } from '../../services/goals/snapshot';
import { evaluateCurrentGoalForBinding } from '../../services/goals/evaluation';
import { withDomainScoreRead } from '../../services/taiko-domain/publication';
import { requiresBindingReverification } from '../../internal/account/legacy-binding.ts';

export const getAccountSyncOverview = async (event: H3Event) => {
  const user = await requireAccountUser(event);
  const binding = await getCurrentBindingRow(user.id);
  const verified = binding && !requiresBindingReverification(binding);
  if (verified && binding?.source === 'hiroba')
    await recoverHirobaLog(user.id, binding.taiko_id, readSessionTokenFromEvent(event));
  const [log, cooldown, targets, hasUserdata, access, currentBinding] = await Promise.all([
    binding ? getLastSyncLogRow(user.id, binding.taiko_id) : null,
    getSyncCooldownState(user.id),
    loadSyncTargets(),
    binding && verified ? userdataFileExists(binding.taiko_id) : false,
    binding && verified && canManageExternalScoreToken(binding)
      ? tokenAction(binding, readSessionTokenFromEvent(event), 'status') : null,
    binding && verified ? enrichAuthorizedCurrentTitle(sanitizeBinding(binding)) : binding ? sanitizeBinding(binding) : null
  ]);
  if (binding) assertBindingIdentity(binding, await getCurrentBindingRow(user.id));
  return {
    currentBinding, hasUserdata,
    canSyncFromWahlap: Boolean(access?.available), scoreTokenAvailable: Boolean(access),
    scoreToken: access?.status ?? null, targets: toPublicSyncTargets(targets),
    cooldownRemainingSeconds: cooldown.remainingSeconds, cooldownUntil: cooldown.availableAt,
    lastSync: syncLogForDisplay(toPublicSyncLog(log), resolveViewerLocale(event))
  };
};

export const submitAccountSync = async (event: H3Event, payload: Record<string, unknown>) => {
  const user = await requireAccountUser(event);
  const userId = user.id;
  const { binding: currentBinding } = await captureAccountSyncOwner(userId);
  if (payload.profileId !== undefined && payload.profileId !== String(currentBinding.id)) throw createError({ statusCode: 409, statusMessage: 'profile-changed' });
  const requestedIds = Array.from(
    new Set(
      (Array.isArray(payload.targetIds) ? payload.targetIds : [])
        .map((item) => String(item || "").trim())
        .filter(Boolean)
    )
  );
  if (!requestedIds.length) {
    throw createError({ statusCode: 400, statusMessage: "请至少选择一个同步目标" });
  }
  // Failure to capture evidence must not prevent a legitimate score sync.
  const before = payload.receiptOnly === true ? null : await withDomainScoreRead(currentBinding.taiko_id, async () => {
    const { revision, provenance } = await readGoalSnapshot(currentBinding.taiko_id, true);
    return { revision, provenance };
  }).catch(() => null);
  const logRow = await dispatchOwnedAccountSync(userId, currentBinding, requestedIds, payload.requestId,
    readSessionTokenFromEvent(event), payload.receiptOnly === true);
  // The owned worker receipt proves acquisition preceded downstream dispatch;
  // even partial/failed delivery can have published local scores. Check the
  // actual observation under the evaluator's SH lease, never log.status/mtime.
  const goalEvaluation = await evaluateCurrentGoalForBinding(userId, { profileId: String(currentBinding.id) }, before)
    .catch(() => ({ profileId: String(currentBinding.id), outcome: 'evaluation-error' as const, activeGoal: null, recentCompletedGoal: null }));
  return {
    ok: true,
    goalEvaluation,
    currentBinding: sanitizeBinding(currentBinding),
    log: syncLogForDisplay(toPublicSyncLog(logRow), resolveViewerLocale(event))
  };
};

async function writeImport<T>(event: H3Event, binding: BindingRow, task: (binding: BindingRow) => Promise<T>) {
  if (requiresBindingReverification(binding)) throw createError({statusCode:409,statusMessage:"请重新验证绑定"});
  return withWriteOwner(binding, readSessionTokenFromEvent(event), () =>
    withDomainScoreWrite(binding.taiko_id, () => task(binding)));
}

async function recordImport(payload: Parameters<typeof insertSyncLog>[0]) {
  try { return await insertSyncLog(payload); }
  catch { console.warn("[account-sync] import log unavailable after publication"); return null; }
}

export const importKinokoScores = async (event: H3Event, payload: Record<string, unknown>, now = new Date()) => {
  const user = await requireAccountUser(event);
  const currentBinding = await getCurrentBindingRow(user.id);
  if (!currentBinding) throw createError({ statusCode: 400, statusMessage: "请先绑定导入目标账号" });

  if (payload.profileId !== undefined && payload.profileId !== String(currentBinding.id))
    throw createError({ statusCode: 409, statusMessage: "profile-changed" });
  const apiKey = String(payload.apiKey || "").trim();
  if (!/^tk_[A-Za-z0-9_-]{20,200}$/.test(apiKey)) {
    throw createError({ statusCode: 400, statusMessage: "请输入有效的菌菌控制台 API 密钥" });
  }
  const cooldown = await getSyncCooldownState(user.id);
  if (cooldown.remainingSeconds > 0) {
    throw createError({
      statusCode: 429,
      statusMessage: `同步冷却中，请在 ${cooldown.remainingSeconds} 秒后重试`,
      data: cooldown
    });
  }

  const expected = captureBindingIdentity(currentBinding);
  const taikoId = currentBinding.taiko_id;
  const fetched = await fetchKinokoScores(apiKey, now);
  if (fetched.playerId !== taikoId) {
    throw createError({
      statusCode: 409,
      statusMessage: `密钥默认账号（${fetched.playerId}）与当前绑定账号（${taikoId}）不一致，已停止迁移`
    });
  }
  if (!fetched.songs.length) throwNoKinokoRecords(fetched.timeSummary);
  const summary = await writeImport(event, currentBinding, async binding => {
    assertBindingIdentity(expected, binding);
    const userdata = await readUserdata(taikoId, { profile: { userid: taikoId }, songs: [] });
    const result = mergeKinokoScores(userdata, fetched.songs, now);
    if (!result.added && !result.updated) throwKinokoUnchanged();
    rebuildUserdataAchievement(userdata);
    if (result.added || result.updated) await writeUserdataWithHistory(taikoId, userdata, "kinoko-import");
    return result;
  });

  const partial = fetched.timeSummary.skippedTimeRecords > 0;
  const message = partial ? `已更新成绩，跳过 ${fetched.timeSummary.skippedTimeRecords} 条异常时间记录` : `已读取 ${summary.total} 条，新增 ${summary.added} 条，更新 ${summary.updated} 条`;
  const result = {
    targetId: "kinoko-import",
    label: "菌菌控制台迁移",
    ok: true,
    statusCode: 200,
    message,
    receivedBytes: fetched.receivedBytes,
    decompressedBytes: fetched.receivedBytes,
    songCount: summary.total
  };
  const logRow = await recordImport({
    userId: user.id,
    taikoId,
    status: "success",
    targetIds: ["kinoko-import"],
    results: [result],
    originalBytes: fetched.receivedBytes,
    compressedBytes: fetched.receivedBytes
  });
  return {
    ok: true,
    published: true,
    partial,
    message: syncMessage(message, resolveViewerLocale(event), true),
    timeSummary: fetched.timeSummary,
    sourcePlayerId: fetched.playerId,
    targetTaikoId: taikoId,
    summary,
    log: syncLogForDisplay(toPublicSyncLog(logRow), resolveViewerLocale(event))
  };
};

export const importKinokoScoreHistory = async (event: H3Event, payload: Record<string, unknown>, now = new Date()) => {
  const user = await requireAccountUser(event);
  const currentBinding = await getCurrentBindingRow(user.id);
  if (!currentBinding) throw createError({ statusCode: 400, statusMessage: "请先绑定迁移目标账号" });

  if (payload.profileId !== undefined && payload.profileId !== String(currentBinding.id))
    throw createError({ statusCode: 409, statusMessage: "profile-changed" });
  const apiKey = String(payload.apiKey || "").trim();
  if (!/^tk_[A-Za-z0-9_-]{20,200}$/.test(apiKey)) {
    throw createError({ statusCode: 400, statusMessage: "请输入有效的菌菌控制台 API 密钥" });
  }
  const cooldown = await getSyncCooldownState(user.id);
  if (cooldown.remainingSeconds > 0) {
    throw createError({
      statusCode: 429,
      statusMessage: `同步冷却中，请在 ${cooldown.remainingSeconds} 秒后重试`,
      data: cooldown
    });
  }

  const expected = captureBindingIdentity(currentBinding);
  const taikoId = currentBinding.taiko_id;
  const fetched = await fetchKinokoHistory(apiKey, now);
  if (fetched.playerId !== taikoId) {
    throw createError({
      statusCode: 409,
      statusMessage: `密钥默认账号（${fetched.playerId}）与当前绑定账号（${taikoId}）不一致，已停止迁移`
    });
  }

  if (!fetched.records.length) throwNoKinokoRecords(fetched.timeSummary);
  const summary = await writeImport(event, currentBinding, async binding => {
    assertBindingIdentity(expected, binding);
    const existed = await userdataFileExists(taikoId);
    const userdata = existed
      ? await readUserdata(taikoId)
      : { _meta: { full: true, source: "wahlap", source_account: taikoId }, profile: { userid: taikoId }, songs: [] };
    assertKinokoCurrentTime(userdata, now);
    const history = await writeKinokoHistorySnapshots(taikoId, fetched.records, userdata, now);
    const current = mergeKinokoScores(userdata, fetched.latestSongs, now);
    if (!history.snapshotFiles && !current.added && !current.updated) throwKinokoUnchanged();
    if (!existed || current.added > 0 || current.updated > 0) {
      rebuildUserdataAchievement(userdata);
      await writeUserdataWithHistory(taikoId, userdata, "kinoko-history-current");
    }
    return { history, current };
  });

  const partial = fetched.timeSummary.skippedTimeRecords > 0;
  const message = partial ? `已导入有效历史，跳过 ${fetched.timeSummary.skippedTimeRecords} 条异常时间记录` : `历史 ${summary.history.importedRecords} 条新增、${summary.history.skippedRecords} 条已存在，写入 ${summary.history.snapshotFiles} 个兼容快照`;
  const result = {
    targetId: "kinoko-history-import",
    label: "菌菌控制台完整历史迁移",
    ok: true,
    statusCode: 200,
    message,
    receivedBytes: fetched.receivedBytes,
    decompressedBytes: fetched.receivedBytes,
    songCount: summary.history.uniqueRecords
  };
  const logRow = await recordImport({
    userId: user.id,
    taikoId,
    status: "success",
    targetIds: ["kinoko-history-import"],
    results: [result],
    originalBytes: fetched.receivedBytes,
    compressedBytes: fetched.receivedBytes
  });
  return {
    ok: true,
    published: true,
    partial,
    message: syncMessage(message, resolveViewerLocale(event), true),
    timeSummary: fetched.timeSummary,
    sourcePlayerId: fetched.playerId,
    targetTaikoId: taikoId,
    summary,
    log: syncLogForDisplay(toPublicSyncLog(logRow), resolveViewerLocale(event))
  };
};

const throwNoKinokoRecords = (summary: object): never => {
  throw createError({ statusCode: 422, statusMessage: "没有可导入的有效记录，现有成绩未改动", data: { code: "KINOKO_NO_ELIGIBLE_RECORDS", published: false, summary } });
};
const throwKinokoUnchanged = (): never => {
  throw createError({ statusCode: 409, statusMessage: "记录已存在，没有新增成绩", data: { code: "KINOKO_UNCHANGED", published: false } });
};
