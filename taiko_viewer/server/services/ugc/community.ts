import { chartActivity } from '../../infrastructure/da2/chart-activity.ts';
import type {
  ChartDifficultyVoteValue,
  CommunityChartActivity,
  CommunityChartActivityPayload
} from "../../../types/ugc";
import { aggregateDifficultyVotes, selectCommonTagAggregates } from "./aggregate";
import { getSongCatalog } from "../content/songs";
import { getSongCoverUrl } from "../content/covers";

type DifficultyRow = { chartId: number; value: ChartDifficultyVoteValue; verifiedPlay: number };
type TagRow = { chartId: number; slug: string; labelKey: string; groupKey: string; count: number; voters: number };
type TipRow = { chartId: number; body: string; helpfulCount: number; createdAt: Date | string };

const toIsoOrNull = (value: Date | string | null | undefined) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

export const getCommunityChartActivity = async (limitInput = 8): Promise<CommunityChartActivityPayload> => {
  const limit = Math.min(10, Math.max(1, Math.trunc(Number(limitInput) || 8)));
  const {candidateRows,difficultyRows,tagRows,tipRows}=await chartActivity();
  if(!candidateRows.length)return {items:[]};
  const songs=await getSongCatalog();
  const difficultyByChart = new Map<number, DifficultyRow[]>();
  for (const row of difficultyRows) {
    const bucket = difficultyByChart.get(Number(row.chartId)) || [];
    bucket.push(row);
    difficultyByChart.set(Number(row.chartId), bucket);
  }
  const tagsByChart = new Map<number, TagRow[]>();
  for (const row of tagRows) {
    const bucket = tagsByChart.get(Number(row.chartId)) || [];
    bucket.push(row);
    tagsByChart.set(Number(row.chartId), bucket);
  }
  const tipByChart = new Map<number, TipRow>();
  for (const row of tipRows) if (!tipByChart.has(Number(row.chartId))) tipByChart.set(Number(row.chartId), row);
  const songMap = new Map(songs.map((song) => [Number(song.id), song]));

  const items = candidateRows.map((row): CommunityChartActivity | null => {
    const chartId = Number(row.chartId);
    const songId = Number(row.songId);
    const difficulty = Number(row.difficultyCode) as CommunityChartActivity["difficulty"];
    const song = songMap.get(songId);
    if (!song) return null;
    const votes = difficultyByChart.get(chartId) || [];
    const aggregate = aggregateDifficultyVotes(votes.map((vote) => ({ value: Number(vote.value) as ChartDifficultyVoteValue, verifiedPlay: Boolean(vote.verifiedPlay) })));
    const commonTags = selectCommonTagAggregates(
      (tagsByChart.get(chartId) || []).map((tag) => ({ slug: String(tag.slug), labelKey: String(tag.labelKey), groupKey: String(tag.groupKey), count: Number(tag.count) })),
      Math.max(...(tagsByChart.get(chartId) || []).map((tag) => Number(tag.voters)), 0)
    ).slice(0, 3);
    const tip = tipByChart.get(chartId);
    const levelValue = song[`level_${difficulty}` as keyof typeof song];
    const levelNumber = Number(levelValue);
    return {
      chartId: String(chartId), songId, difficulty,
      songTitle: String(song.song_name || song.song_name_jp || `#${songId}`),
      songTitleJp: String(song.song_name_jp || ""), cover: getSongCoverUrl(songId),
      level: Number.isFinite(levelNumber) && levelNumber > 0 ? Math.trunc(levelNumber) : null,
      difficultySummary: votes.length ? aggregate.summary : null,
      participantCount: Number(row.participantCount || 0),
      tags: commonTags.map((tag) => ({ slug: tag.slug, labelKey: tag.labelKey, count: tag.count })),
      tipPreview: tip ? { body: String(tip.body), helpfulCount: Number(tip.helpfulCount || 0) } : null,
      activityAt: toIsoOrNull(row.activityAt),
      href: `/songs/${songId}?difficulty=${difficulty}#chart-ugc`
    };
  }).filter((item): item is CommunityChartActivity => Boolean(item));

  const seen = new Set<string>();
  return { items: items.filter((item) => !seen.has(item.chartId) && seen.add(item.chartId)).slice(0, limit) };
};
