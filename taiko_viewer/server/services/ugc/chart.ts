import { publishedId } from '../../infrastructure/da2/catalog.ts';
import { createError } from 'h3';
import { lookupChart } from '../../infrastructure/da2/community.ts';
import type { ChartDifficultyCode, ChartUgcStatus } from "../../../types/ugc";
import { isChartDifficultyCode } from "./constants";

export type ResolvedUgcChart = {
  chartId: number;
  songId: number;
  difficultyCode: ChartDifficultyCode;
  sourceKey: string;
  catalogRevision: string;
  status: ChartUgcStatus;
};

export const assertChartLookupInput = (songIdInput: unknown, difficultyInput: unknown) => {
  const songId = Number(songIdInput);
  const difficultyCode = Number(difficultyInput);
  if (!Number.isInteger(songId) || songId <= 0) {
    throw createError({ statusCode: 400, statusMessage: "歌曲 ID 无效" });
  }
  if (!isChartDifficultyCode(difficultyCode)) {
    throw createError({ statusCode: 400, statusMessage: "谱面难度无效" });
  }
  return { songId, difficultyCode };
};

export const resolveChart = async (
  songIdInput: unknown,
  difficultyInput: unknown,
  options: { allowInactive?: boolean } = {}
): Promise<ResolvedUgcChart> => {
  const { songId, difficultyCode } = assertChartLookupInput(songIdInput, difficultyInput);
  // An old song ID can have its own chart and comments. Never shadow that row.
  let row = await lookupChart(songId,difficultyCode);
  if (!row) {
    const id = await publishedId(songId);
    if (id !== songId) row = await lookupChart(id,difficultyCode);
  }
  if (!row) throw createError({ statusCode: 404, statusMessage: "谱面不存在" });
  if (row.status !== "active" && !(options.allowInactive && row.status === "inactive")) {
    throw createError({ statusCode: 410, statusMessage: "谱面当前不可用" });
  }
  return {
    chartId: Number(row.chartId),
    songId: Number(row.songId),
    difficultyCode: Number(row.difficultyCode) as ChartDifficultyCode,
    sourceKey: String(row.sourceKey),
    catalogRevision: String(row.catalogRevision),
    status: row.status
  };
};
