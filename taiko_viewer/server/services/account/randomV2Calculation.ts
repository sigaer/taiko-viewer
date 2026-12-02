import { calculateV2AtAccuracy } from "../../../utils/rtCalculator.ts";
import {
  chartKey,
  difficulties,
  fields,
  type Constants,
  type RatedPlay,
  type RandomRating,
} from "../../../types/random-v2-rating.ts";
import type { LegacyScoreRecord } from "../../domain/score-read-contract.ts";
import { canonicalSongId } from "../../domain/catalog-identity.ts";
import type { JoinedExperiment } from "../content/randomV2Catalog.ts";
import { classifyScoreRandomMode, type Evidence } from "./randomV2Evidence.ts";
import { fullScoreReference, aggregateCenter } from "./randomV2Top20.ts";

const exceptions = new Set(["775:4", "775:5", "1032:5", "1037:4", "1356:4"]);
type RecordedPlay = RatedPlay & { record: LegacyScoreRecord };

export function rankRandomPlays(
  records: LegacyScoreRecord[],
  proof: Map<LegacyScoreRecord, Evidence>,
  db: JoinedExperiment,
) {
  const modeCounts: RandomRating["modeCounts"] = { normal: 0, small: 0, large: 0, unknown: 0 };
  let inversionCount = 0;
  const exclusionCounts = {
    unsupported_modifier: 0,
    unknown: 0,
    missing_constants: 0,
    quality: 0,
    below_75: 0,
    invalid_notes: 0,
    unsupported_chart: 0,
  };
  const full: RecordedPlay[] = [],
    sample: RecordedPlay[] = [],
    experiment: RecordedPlay[] = [];
  for (const row of records) {
    const level = Number(row.level),
      id = canonicalSongId(row.song_no, db.identities);
    const key = chartKey(id, difficulties[level - 3]);
    const chart = db.charts.get(key);
    if (!chart) {
      exclusionCounts.unsupported_chart++;
      continue;
    }
    const { mode, inverted, scrollSpeed, reason } = classifyScoreRandomMode(row, proof.get(row));
    if (reason === "unsupported_modifier") exclusionCounts.unsupported_modifier++;
    modeCounts[mode]++;
    if (inverted) inversionCount++;
    const good = Number(row.good_cnt ?? 0),
      ok = Number(row.ok_cnt ?? 0),
      bad = Number(row.ng_cnt ?? 0);
    if (
      ![good, ok, bad].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      good + ok + bad > chart.totalNotes
    ) {
      exclusionCounts.invalid_notes++;
      continue;
    }
    const perfect = Number(row.dondaful_combo_cnt) > 0 && !exceptions.has(id + ":" + level);
    const a = perfect ? 1 : (good + ok * 0.5) / chart.totalNotes,
      badRate = perfect ? 0 : bad / chart.totalNotes;
    if (a < 0.75) {
      exclusionCounts.below_75++;
      continue;
    }
    const original = calculateV2AtAccuracy(chart, a, badRate);
    const play: RecordedPlay = {
      record: row,
      ...original,
      songId: id,
      level,
      title: chart.songName,
      mode,
      inverted,
      scrollSpeed,
      score: Number(row.high_score) || 0,
      good,
      ok,
      bad,
      originalConstant: chart.mainConstant,
      usedConstant: chart.mainConstant,
    };
    full.push(play);
    if (reason === "unsupported_modifier") continue;
    if (mode === "unknown") {
      exclusionCounts.unknown++;
      continue;
    }
    if (mode === "normal") {
      sample.push(play);
      experiment.push(play);
      continue;
    }
    const sim = db.index.get(key);
    if (!sim) {
      exclusionCounts.missing_constants++;
      continue;
    }
    if (sim.flags.length) {
      exclusionCounts.quality++;
      continue;
    }
    sample.push(play);
    const means = Object.fromEntries(fields.map((k) => [k, sim[mode][k].mean])) as Constants;
    experiment.push({
      ...play,
      ...calculateV2AtAccuracy({ ...chart, ...means }, a, badRate),
      usedConstant: means.mainConstant,
    });
  }
  const ref = fullScoreReference(db.charts, db.catalogVersion);
  const { summary: experimental, top20 } = aggregateCenter(experiment, ref);
  const original = aggregateCenter(sample, ref);
  const result = {
    fullOriginal: aggregateCenter(full, ref).summary,
    sameSampleOriginal: original.summary,
    experimental,
    top20: top20.map(({ record, ...play }) => play),
    dimensions: experimental.dimensions,
    modeCounts,
    inversionCount,
    exclusionCounts,
    algorithmProfile: "v2-center-20261010",
    datasetVersion: db.meta.datasetVersion,
    versionMatches: db.meta.versionMatches,
  };
  return { result, winners: top20, originalTop: original.top20 };
}

export function calculateRandomRating(...args: Parameters<typeof rankRandomPlays>) {
  return rankRandomPlays(...args).result;
}
