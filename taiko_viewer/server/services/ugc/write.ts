import type { TaikoAdminUser } from '../../utils/admin/auth';
import {pendingReports,submitReport} from '../../infrastructure/da2/ugc-admin.ts';
import {moderate} from '../../infrastructure/da2/community-write.ts';
import {createError} from 'h3';
import {ugc} from '../../infrastructure/da2/ugc.ts';
import type { ViewerChartUgcState } from "../../../types/ugc";
import type { ResolvedUgcChart } from "./chart";
import { hasVerifiedPlayForChart } from "./verified-play";
import { getViewerChartUgcState } from "./read";
import { normalizeDifficultyVoteValue, normalizeModerationReason, normalizeReportReason, normalizeTipBody, normalizeUgcTagSlugs } from "./validation";
import type { ViewerTipStatus } from "../../../types/ugc";
import { UGC_ANONYMOUS_AVATAR_URL, UGC_ANONYMOUS_DISPLAY_NAME } from "./constants";
import { getSongCatalog } from "../content/songs";

export const setChartDifficultyVote = async (
  userId: number,
  chart: ResolvedUgcChart,
  valueInput: unknown
): Promise<ViewerChartUgcState> => {
  const value = normalizeDifficultyVoteValue(valueInput);
  await ugc.vote(userId,chart,value,value!==null && await hasVerifiedPlayForChart(userId,chart)); return getViewerChartUgcState(chart,userId);
};

export const replaceChartTags = async (
  userId: number,
  chart: ResolvedUgcChart,
  slugsInput: unknown
): Promise<ViewerChartUgcState> => {
  const slugs = normalizeUgcTagSlugs(slugsInput);
  await ugc.tags(userId,chart,slugs,await hasVerifiedPlayForChart(userId,chart)); return getViewerChartUgcState(chart,userId);
};

export const upsertChartTip = async (userId: number, chart: ResolvedUgcChart, bodyInput: unknown) => {
  const body = normalizeTipBody(bodyInput);
  return ugc.tip(userId,chart,body,await hasVerifiedPlayForChart(userId,chart));
};

export const deleteChartTip = async (userId: number, chart: ResolvedUgcChart) => {
  return ugc.deleteTip(userId,chart);
};

export const setTipHelpful = async (userId: number, tipIdInput: unknown, enabledInput: unknown) => {
  const tipId = Number(tipIdInput);
  if (!Number.isSafeInteger(tipId) || tipId <= 0 || typeof enabledInput !== "boolean") {
    throw createError({ statusCode: 400, statusMessage: "有帮助操作无效" });
  }
  return ugc.helpful(userId,tipId,enabledInput);
};

export const reportChartTip = async (userId: number, tipIdInput: unknown, reasonInput: unknown) => {
  const tipId = Number(tipIdInput);
  if (!Number.isSafeInteger(tipId) || tipId <= 0) throw createError({ statusCode: 400, statusMessage: "提示 ID 无效" });
  const reason = normalizeReportReason(reasonInput);
  return submitReport(userId,tipId,reason);
};

export const moderateChartTip = async (operatorUserId: number | null, tipIdInput: unknown, actionInput: unknown, reasonInput: unknown, request?: unknown, remoteAdmin?: TaikoAdminUser) => {
  const tipId = Number(tipIdInput);
  const action = actionInput === "hide" || actionInput === "restore" ? actionInput : null;
  if (!Number.isSafeInteger(tipId) || tipId <= 0 || !action) throw createError({ statusCode: 400, statusMessage: "管理操作无效" });
  const reason = normalizeModerationReason(reasonInput);
  await moderate(operatorUserId,request,'ugc',tipId,action,true,reason,remoteAdmin);
  return {tipId:String(tipId),status:(action==='hide'?'hidden':'active') as ViewerTipStatus,action};
};

export const listChartTipReports = async () => {
  const rows = await pendingReports();
  const songs = await getSongCatalog();
  const songTitles = new Map(songs.map((song) => [Number(song.id), String(song.song_name || song.song_name_jp || `#${song.id}`)]));
  return rows.map((row) => ({
    reportId: String(row.reportId), reason: String(row.reason), status: String(row.reportStatus), createdAt: new Date(row.createdAt).toISOString(),
    firstReportAt: new Date(row.firstReportAt || row.createdAt).toISOString(), latestReportAt: new Date(row.latestReportAt || row.createdAt).toISOString(),
    helpfulCount: Number(row.helpfulCount || 0), reportCount: Number(row.reportCount || 0),
    tip: { tipId: String(row.tipId), body: String(row.body), status: row.tipStatus as ViewerTipStatus, verifiedPlay: Boolean(row.verifiedPlay), author: { displayName: String(row.displayName || UGC_ANONYMOUS_DISPLAY_NAME), avatarUrl: String(row.avatarUrl || UGC_ANONYMOUS_AVATAR_URL), isDeleted: !row.displayName }, chart: { chartId: String(row.chartId), songId: Number(row.songId), difficultyCode: Number(row.difficultyCode) }, songTitle: songTitles.get(Number(row.songId)) || `#${row.songId}` }
  }));
};
