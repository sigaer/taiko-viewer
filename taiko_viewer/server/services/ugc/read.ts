import {ugc} from '../../infrastructure/da2/ugc.ts';
import type { ChartDifficultyVoteValue, ChartUgcSummary, ViewerChartUgcState } from "../../../types/ugc";
import { aggregateDifficultyVotes, selectCommonTagAggregates } from "./aggregate";
import type { ResolvedUgcChart } from "./chart";
import {
  UGC_ANONYMOUS_AVATAR_URL,
  UGC_ANONYMOUS_DISPLAY_NAME,
  UGC_INITIAL_TIP_LIMIT
} from "./constants";

const toIso = (value: Date | string) => {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value || "") : date.toISOString();
};

export const getPublicChartUgcSummary = async (chart: ResolvedUgcChart): Promise<ChartUgcSummary> => {
  const [difficultyRows, tagRows, tagVoterRows, availableTagRows, tipRows] = await ugc.summary(chart, UGC_INITIAL_TIP_LIMIT);
  return {
    readOnly: chart.status !== "active",
    chart: { chartId: String(chart.chartId), songId: chart.songId, difficultyCode: chart.difficultyCode },
    difficulty: aggregateDifficultyVotes(
      difficultyRows.map((row) => ({ value: Number(row.value) as ChartDifficultyVoteValue, verifiedPlay: Boolean(row.verifiedPlay) }))
    ),
    tags: selectCommonTagAggregates(
      tagRows.map((row) => ({ slug: String(row.slug), labelKey: String(row.labelKey), groupKey: String(row.groupKey), count: Number(row.count) })),
      Number(tagVoterRows[0]?.count || 0)
    ),
    availableTags: chart.status !== "active" ? [] : availableTagRows.map((row) => ({
      slug: String(row.slug),
      labelKey: String(row.labelKey),
      groupKey: String(row.groupKey),
      sortOrder: Number(row.sortOrder)
    })),
    tips: tipRows.map((row) => ({
      tipId: String(row.tipId),
      body: String(row.body),
      helpfulCount: Number(row.helpfulCount),
      verifiedPlay: Boolean(row.verifiedPlay),
      author: {
        displayName: String(row.displayName || UGC_ANONYMOUS_DISPLAY_NAME),
        avatarUrl: String(row.avatarUrl || UGC_ANONYMOUS_AVATAR_URL),
        isDeleted: !row.displayName
      },
      createdAt: toIso(row.createdAt)
    }))
  };
};

export const getViewerChartUgcState = async (chart: ResolvedUgcChart, userId: number): Promise<ViewerChartUgcState> => {
  return ugc.state(userId,chart);
};
