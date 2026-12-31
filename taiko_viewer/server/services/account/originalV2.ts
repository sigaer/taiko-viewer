import type { SongCatalogItem, V2ConstantsItem } from "../../../types/content";
import { chartKey, difficulties } from "../../../types/random-v2-rating.ts";
import { calculateV2AtAccuracy } from "../../../utils/rtCalculator.ts";
import { buildSongIdentityMap, canonicalSongId } from "../../domain/catalog-identity.ts";
import type { LegacyScoreRecord } from "../../domain/score-read-contract.ts";
import { aggregateCenter, fullScoreReference } from "./randomV2Top20.ts";

const exceptions = new Set(["775:4", "775:5", "1032:5", "1037:4", "1356:4"]);

export function originalV2Catalog(rows: V2ConstantsItem[], songs: SongCatalogItem[]) {
  const charts = new Map<string, V2ConstantsItem>();
  const ambiguous = new Set<string>();
  for (const row of rows) {
    const key = chartKey(row.id, row.difficulty);
    if (charts.has(key)) ambiguous.add(key);
    charts.set(key, row);
  }
  for (const key of ambiguous) charts.delete(key);
  return { charts, identities: buildSongIdentityMap(songs) };
}
type Catalog = ReturnType<typeof originalV2Catalog>;

// Shared by the full original (A) result and the experiment's reference plays.
// Random flags and their historical evidence affect B/C only.
export function originalV2Play(row: LegacyScoreRecord, db: Catalog) {
  const level = Number(row.level), id = canonicalSongId(row.song_no, db.identities);
  const key = chartKey(id, difficulties[level - 3]);
  const chart = db.charts.get(key);
  if (!chart) return null;
  const good = Number(row.good_cnt ?? 0), ok = Number(row.ok_cnt ?? 0), bad = Number(row.ng_cnt ?? 0);
  if (![good, ok, bad].every(n => Number.isSafeInteger(n) && n >= 0) || good + ok + bad > chart.totalNotes)
    return { excluded: "invalid_notes" as const };
  const perfect = Number(row.dondaful_combo_cnt) > 0 && !exceptions.has(id + ":" + level);
  const a = perfect ? 1 : (good + ok * 0.5) / chart.totalNotes;
  const badRate = perfect ? 0 : bad / chart.totalNotes;
  if (a < 0.75) return { excluded: "below_75" as const };
  const play = {
    ...calculateV2AtAccuracy(chart, a, badRate),
    songId: id, level, title: chart.songName, score: Number(row.high_score) || 0,
    good, ok, bad, originalConstant: chart.mainConstant, usedConstant: chart.mainConstant,
  };
  return { key, chart, a, badRate, play };
}

export function fullOriginalV2(records: LegacyScoreRecord[], db: Catalog) {
  const plays = [];
  for (const record of records) {
    const result = originalV2Play(record, db);
    if (result?.play) plays.push(result.play);
  }
  return aggregateCenter(plays, fullScoreReference(db.charts)).summary;
}
