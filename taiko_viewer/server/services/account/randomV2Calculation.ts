import { calculateV2AtAccuracy } from "../../../utils/rtCalculator.ts";
import {
  fields,
  type Constants,
  type RatedPlay,
  type RandomRating,
} from "../../../types/random-v2-rating.ts";
import type { LegacyScoreRecord } from "../../domain/score-read-contract.ts";
import { originalV2Play } from "./originalV2.ts";
import type { JoinedExperiment } from "../content/randomV2Catalog.ts";
import { classifyScoreRandomMode, type Evidence } from "./randomV2Evidence.ts";
import { fullScoreReference, aggregateCenter } from "./randomV2Top20.ts";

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
    const result = originalV2Play(row, db);
    if (!result) {
      exclusionCounts.unsupported_chart++;
      continue;
    }
    const { mode, inverted, scrollSpeed, reason } = classifyScoreRandomMode(row, proof.get(row));
    if (reason === "unsupported_modifier") exclusionCounts.unsupported_modifier++;
    modeCounts[mode]++;
    if (inverted) inversionCount++;
    if (result.excluded) {
      exclusionCounts[result.excluded]++;
      continue;
    }
    const { key, chart, a, badRate, play: original } = result;
    const play: RecordedPlay = { ...original, record: row, mode, inverted, scrollSpeed };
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
    mapping: db.meta.mapping,
  };
  return { result, winners: top20, originalTop: original.top20 };
}

export function calculateRandomRating(...args: Parameters<typeof rankRandomPlays>) {
  return rankRandomPlays(...args).result;
}
