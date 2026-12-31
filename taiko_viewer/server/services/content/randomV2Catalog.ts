import type { SongCatalogItem, V2ConstantsItem } from "../../../types/content";
import {
  chartKey,
  difficulties,
  fields,
  type Simulation,
  type Field,
} from "../../../types/random-v2-rating.ts";
import type { parseRandomV2 } from "./randomV2Files.ts";
import { v2ChartIdentity } from "./v2ConstantsModel.ts";
import { buildSongIdentityMap, canonicalSongId } from "../../domain/catalog-identity.ts";

export function joinExperiment(
  data: Awaited<ReturnType<typeof parseRandomV2>>,
  rows: V2ConstantsItem[],
  songs: SongCatalogItem[],
) {
  const charts = new Map(rows.map((c) => [chartKey(c.id, c.difficulty), c]));
  const ambiguous = new Set<string>();
  const seen = new Set<string>();
  for (const row of rows) {
    const key = chartKey(row.id, row.difficulty);
    if (seen.has(key)) ambiguous.add(key);
    seen.add(key);
  }
  for (const key of ambiguous) charts.delete(key);
  const catalog = new Map(songs.map((s) => [Number(s.id), s]));
  const dataQuality: Record<string, number> = {};
  const items = [...data.index.entries()].map(([key, row]) => {
    const chart = charts.get(key),
      song = catalog.get(row.songId),
      level = difficulties.indexOf(row.difficulty) + 3;
    const flags = new Set(row.flags);
    if (!chart || chart.totalNotes !== row.totalNotes) flags.add("chart_identity");
    const star = Number(song?.[`level_${level}` as "level_3"]);
    const selected = chart && v2ChartIdentity.get(chart);
    if (
      !song ||
      !(star > 0) ||
      (selected &&
        (![row.difficulty, row.difficulty + "_single"].includes(selected.course) ||
          (selected.branch && selected.branch !== row.branch)))
    )
      flags.add("chart_identity");
    if (Number(song?.max_combo?.[level - 1]) !== row.totalNotes) flags.add("catalog_conflict");
    for (const reason of flags) dataQuality[reason] = (dataQuality[reason] || 0) + 1;
    const original = chart
      ? Object.fromEntries(fields.map(k => [k, chart[k]])) as typeof row.original
      : row.original;
    return { ...row, original, star: Number.isFinite(star) ? star : null, flags: [...flags] };
  });
  const index = new Map(items.map((row) => [chartKey(row.songId, row.difficulty), row]));
  const overview = (mode: Simulation) => {
    let sum = 0,
      up = 0,
      down = 0,
      max = -1;
    let largest: { songId: number; difficulty: string; title: string; delta: number } | null = null;
    for (const row of items) {
      const delta = row[mode].mainConstant.mean - row.original.mainConstant;
      sum += delta;
      if (delta > 1e-9) up++;
      if (delta < -1e-9) down++;
      if (Math.abs(delta) > max) {
        max = Math.abs(delta);
        largest = { songId: row.songId, title: row.title, difficulty: row.difficulty, delta };
      }
    }
    const n = items.length || 1;
    return {
      meanDelta: sum / n,
      up: up / n,
      down: down / n,
      unchanged: (items.length - up - down) / n,
      largest,
    };
  };
  return {
    items,
    index,
    charts,
    catalogVersion: "",
    identities: buildSongIdentityMap(songs),
    skipped: data.skipped,
    meta: {
      datasetVersion: data.datasetVersion,
      generatedAt: data.generatedAt,
      algorithmVersion: data.algorithmVersion,
      samplesPerMode: data.samplesPerMode,
      dataQuality,
      mapping: "song_id+difficulty",
      coverage: {
        simulated: items.length,
        eligible: items.filter((row) => !row.flags.length).length,
        skipped: data.skipped.size,
      },
      overview: { small: overview("small"), large: overview("large") },
    },
  };
}
export type JoinedExperiment = ReturnType<typeof joinExperiment>;
export function queryExperiment(
  db: JoinedExperiment,
  q: Record<string, unknown>,
  matchedSongIds?: Set<number>,
  market?: { selected: boolean; charts: ReturnType<typeof import('./regionCharts').chartCollection> },
) {
  const mode = q.mode === "large" ? "large" : "small";
  const dim = fields.includes(q.dimension as Field) ? (q.dimension as Field) : "mainConstant";
  const sort = fields.includes(q.sortBy as Field) ? (q.sortBy as Field) : dim;
  const keyword = String(q.keyword || "")
    .trim()
    .toLowerCase();
  const bound = (v: unknown, fallback: number) =>
    v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : fallback;
  const min = bound(q.min, -Infinity),
    max = bound(q.max, Infinity);
  const pageSize = Math.min(100, Math.max(1, Math.floor(bound(q.pageSize, 25))));
  const page = Math.max(1, Math.floor(bound(q.page, 1)));
  const songId = canonicalSongId(Number(q.songId), db.identities);
  const pool =
    q.songId && q.difficulty
      ? [db.index.get(chartKey(songId, String(q.difficulty)))].filter((x) => x !== undefined)
      : db.items;
  const available = market ? pool.flatMap(row => {
    const star = market.charts.chartStar(row.songId, row.difficulty);
    if (market.selected && !star) return [];
    const title = market.charts.title(row.songId, row.title, q.lang);
    return [{ ...row, title, star: market.selected ? star : row.star }];
  }) : pool;
  const rows = available.filter(
    (r) =>
      (!q.songId || r.songId === songId) &&
      (!q.difficulty || q.difficulty === r.difficulty) &&
      (!q.star || r.star === Number(q.star)) &&
      (!keyword ||
        matchedSongIds?.has(r.songId) ||
        r.title.toLowerCase().includes(keyword) ||
        String(r.songId).includes(keyword)) &&
      r[mode][dim].mean >= min &&
      r[mode][dim].mean <= max,
  );
  const value = (r: (typeof rows)[number]) => {
    const delta = r[mode][dim].mean - r.original[dim];
    if (q.sortBy === "impact") return Math.abs(delta);
    if (q.sortBy === "delta") return delta;
    return r[mode][sort].mean;
  };
  rows.sort(
    (a, b) =>
      (value(a) - value(b)) * (q.sortOrder === "asc" ? 1 : -1) ||
      a.songId - b.songId ||
      difficulties.indexOf(a.difficulty) - difficulties.indexOf(b.difficulty),
  );
  const items = rows.slice((page - 1) * pageSize, page * pageSize).map((row) => {
    const { small, large, ...base } = row;
    const mean = Object.fromEntries(fields.map((k) => [k, row[mode][k].mean])) as Record<Field, number>;
    return { ...base, mean, delta: mean[dim] - row.original[dim], ...(q.songId ? { small, large } : {}) };
  });
  return {
    ...db.meta,
    total: rows.length,
    page,
    pageSize,
    items,
    missingReason:
      q.songId && q.difficulty && !rows.length
        ? (db.skipped.get(chartKey(songId, String(q.difficulty))) ?? "not_simulated")
        : null,
  };
}
