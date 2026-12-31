import { calculateV2AtAccuracy } from "../../../utils/rtCalculator.ts";
import type { V2ConstantsItem } from "../../../types/content";
import type { RatedPlay, RatingSummary } from "../../../types/random-v2-rating.ts";

const weightsA = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
const weightsB = [20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
function weighted(top: number[], weights: number[]) {
  let sum = 0,
    denominator = 0;
  top.forEach((v, i) => {
    sum += v * weights[i];
    denominator += weights[i];
  });
  return denominator ? sum / denominator : 0;
}
const metric = (r: { rating: number; dimensions: number[] }, i: number) =>
  i ? r.dimensions[i - 1] : r.rating;
const topValues = (rows: { rating: number; dimensions: number[] }[], i: number) =>
  rows
    .map((r) => metric(r, i))
    .sort((a, b) => b - a)
    .slice(0, 20);
type FullScoreRef = { threshold: number; fullA: number; fullB: number };
const references = new WeakMap<object, FullScoreRef[]>();
let catalogRef: { version: string; ref: FullScoreRef[] } | undefined;
export function fullScoreReference(charts: Map<string, V2ConstantsItem>, version?: string) {
  if (version && catalogRef?.version === version) return catalogRef.ref;
  let ref = references.get(charts);
  if (!ref) {
    const scores = Array.from(charts.values(), (chart) => calculateV2AtAccuracy(chart, 1, 0));
    ref = Array.from({ length: 7 }, (_, i) => {
      const top = topValues(scores, i);
      return { threshold: 14, fullA: weighted(top, weightsA), fullB: weighted(top, weightsB) };
    });
    references.set(charts, ref);
  }
  if (version) catalogRef = { version, ref };
  return ref;
}
export function aggregateCenter<T extends Pick<RatedPlay, "songId" | "level" | "rating" | "dimensions" | "score">>(plays: T[], ref: FullScoreRef[]) {
  const best = new Map<string, T>();
  for (const row of plays) {
    const key = row.songId + ":" + row.level,
      previous = best.get(key);
    if (
      row.rating > 0 &&
      (!previous ||
        row.rating > previous.rating ||
        (row.rating === previous.rating && row.score > previous.score))
    )
      best.set(key, row);
  }
  const rows = [...best.values()];
  const [rating, ...dimensions] = ref.map(({threshold, fullB}, i) => {
    const top = topValues(rows, i),
      a = weighted(top, weightsA),
      b = weighted(top, weightsB);
    return b < threshold || fullB <= threshold ? a : a + ((b - threshold) / (fullB - threshold)) * (15.5 - a);
  });
  const summary: RatingSummary = { rating, dimensions, charts: rows.length };
  return { summary, top20: rows.sort((a, b) => b.rating - a.rating || b.score - a.score).slice(0, 20) };
}
