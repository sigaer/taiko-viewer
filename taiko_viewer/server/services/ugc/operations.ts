import {operatorAccount,moderationHistory,operationsStats} from '../../infrastructure/da2/ugc-admin.ts';
import type { UgcOperationsOverview, UgcOperationsWindow, ChartUgcModerationHistoryItem } from "../../../types/ugc";
import { getSongCatalog } from "../content/songs";

const normalizeWindow = (input: unknown): UgcOperationsWindow =>
  input === "24h" || input === "7d" || input === "30d" || input === "all" ? input : "all";

const ratio = (value: number, total: number) => total ? Number((value / total).toFixed(4)) : 0;

export const resolveUgcOperatorAccountId = async (id: number, username: string) => {
  return operatorAccount(id,username);
};

export const getUgcOperationsOverview = async (input?: unknown): Promise<UgcOperationsOverview> => {
  const window = normalizeWindow(input);
  const [songs,stats] = await Promise.all([getSongCatalog(), operationsStats(window)]);
  const {periods, chartCounts, difficultyVotes, tagVotes, activeTips, deletedTips, hiddenTips, helpful, pendingReports, resolvedReports,
    verifiedDifficulty, verifiedTags, verifiedTips, tagContributors, tipsWithHelpful, tipsWithReports, topCharts, difficultyDistribution, tagFrequency} = stats;
  const [active, withAnyUgc, withDifficultyVotes, withTags, withTips] = chartCounts;
  const songTitles = new Map(songs.map((song) => [Number(song.id), String(song.song_name || song.song_name_jp || `#${song.id}`)]));
  const totalTips = activeTips + deletedTips + hiddenTips;
  return {
    window,
    charts: { active, withAnyUgc, withDifficultyVotes, withTags, withTips },
    contributions: { difficultyVotes, tagVotes, activeTips, deletedTips, hiddenTips, helpful, reportsPending: pendingReports, reportsResolved: resolvedReports },
    quality: {
      verifiedDifficultyCount: verifiedDifficulty,
      verifiedDifficultyRatio: ratio(verifiedDifficulty, difficultyVotes),
      verifiedTagCount: verifiedTags,
      verifiedTagRatio: ratio(verifiedTags, tagVotes),
      verifiedTipCount: verifiedTips,
      verifiedTipRatio: ratio(verifiedTips, totalTips),
      averageTagsPerContributor: tagContributors ? Number((tagVotes / tagContributors).toFixed(2)) : 0,
      tipsWithHelpful,
      tipsWithReports
    },
    periods,
    topCharts: topCharts.map((row) => ({ chartId: String(row.chartId), songId: Number(row.songId), difficultyCode: Number(row.difficultyCode), songTitle: songTitles.get(Number(row.songId)) || `#${row.songId}`, contributions: Number(row.contributions) })),
    difficultyDistribution: difficultyDistribution.map((row) => ({ value: Number(row.value), count: Number(row.count) })),
    tagFrequency: tagFrequency.map((row) => ({ slug: String(row.slug), labelKey: String(row.labelKey), count: Number(row.count) }))
  };
};

export const listChartUgcModerationHistory = async (limitInput?: unknown): Promise<ChartUgcModerationHistoryItem[]> => {
  const limit = Math.min(200, Math.max(1, Math.trunc(Number(limitInput) || 100)));
  return moderationHistory(limit);
};
