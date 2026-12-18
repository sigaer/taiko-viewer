import type { V1ConstantsItem, V1ConstantsPayload, V1ConstantsSortKey } from "../types/content";

// V1 定数表: the rating catalogue's 魔王 / 里 charts (the same rows the Rating calculator's V1 mode reads), named and
// linked through the song catalogue. Pure functions; server/services/content/v1Constants.ts supplies the data.

type Entry = Record<string, unknown>;
type Song = { id: number | string; song_name?: string; song_name_jp?: string };

export const V1_SORT_KEYS: readonly V1ConstantsSortKey[] = ["id", "songName", "difficulty", "constant", "totalNotes", "stamina", "speed", "rhythm", "complex"];
export const V1_ASCENDING_FIRST: readonly V1ConstantsSortKey[] = ["id", "songName", "difficulty"];
const PAGE_SIZES = [25, 50, 100];

const metric = (value: unknown) => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
const norm = (value: unknown) => String(value ?? "").normalize("NFKC").toLocaleLowerCase().trim();

export function buildV1ConstantsRows(entries: readonly Entry[], songs: readonly Song[]): V1ConstantsItem[] {
  const catalog = new Map(songs.map((song) => [Number(song.id), song]));
  const seen = new Set<string>();
  const rows: V1ConstantsItem[] = [];
  for (const entry of entries) {
    const id = Number(entry.id);
    const level = Number(entry.level);
    const totalNotes = Number(entry.combo);
    const constant = metric(entry.score);
    const song = catalog.get(id);
    const key = `${id}/${level}`;
    if (!song || (level !== 4 && level !== 5) || constant === null || !Number.isSafeInteger(totalNotes) || totalNotes <= 0 || seen.has(key)) continue;
    seen.add(key);
    rows.push({
      id,
      songName: song.song_name || String(entry.song_name_cn || entry["曲名"] || id),
      songNameJp: song.song_name_jp || "",
      difficulty: level === 4 ? "oni" : "edit",
      totalNotes,
      constant,
      stamina: metric(entry["体力"]),
      speed: metric(entry["高速处理"]),
      rhythm: metric(entry["节奏处理"]),
      complex: metric(entry["复合处理"])
    });
  }
  return rows;
}

export type V1ConstantsQuery = { keyword?: unknown; difficulty?: unknown; sortBy?: unknown; sortOrder?: unknown; page?: unknown; pageSize?: unknown };

/** Filter, sort and page. `aliasOf` (optional) returns the alias a keyword matched for a song id. */
export function queryV1Constants(rows: readonly V1ConstantsItem[], query: V1ConstantsQuery = {}, aliasOf?: (id: number) => string | null): V1ConstantsPayload {
  const keyword = norm(query.keyword);
  const difficulty = query.difficulty === "oni" || query.difficulty === "edit" ? query.difficulty : "";
  const sortBy = V1_SORT_KEYS.includes(query.sortBy as V1ConstantsSortKey) ? (query.sortBy as V1ConstantsSortKey) : "constant";
  const order = query.sortOrder === "asc" || query.sortOrder === "desc" ? query.sortOrder : V1_ASCENDING_FIRST.includes(sortBy) ? "asc" : "desc";
  const direction = order === "desc" ? -1 : 1;
  const pageSize = PAGE_SIZES.includes(Number(query.pageSize)) ? Number(query.pageSize) : 50;
  const page = Math.max(1, Math.floor(Number(query.page) || 1));

  const filtered: V1ConstantsItem[] = [];
  for (const row of rows) {
    if (difficulty && row.difficulty !== difficulty) continue;
    if (!keyword || String(row.id).includes(keyword) || norm(row.songName).includes(keyword) || norm(row.songNameJp).includes(keyword)) {
      filtered.push(row);
      continue;
    }
    const matchedAlias = aliasOf?.(row.id);
    if (matchedAlias) filtered.push({ ...row, matchedAlias });
  }
  const tie = (a: V1ConstantsItem, b: V1ConstantsItem) => a.id - b.id || (a.difficulty === b.difficulty ? 0 : a.difficulty === "oni" ? -1 : 1);
  filtered.sort((a, b) => {
    if (sortBy === "songName") return a.songName.localeCompare(b.songName, "zh-Hans-CN") * direction || tie(a, b);
    if (sortBy === "difficulty") return (a.difficulty === b.difficulty ? 0 : a.difficulty === "oni" ? -1 : 1) * direction || tie(a, b);
    const left = a[sortBy];
    const right = b[sortBy];
    // A chart without the value stays at the end in both directions.
    if (left === null || right === null) return left === right ? tie(a, b) : left === null ? 1 : -1;
    return (left - right) * direction || tie(a, b);
  });
  const start = (page - 1) * pageSize;
  return { total: filtered.length, page, pageSize, sortBy, sortOrder: order, items: filtered.slice(start, start + pageSize) };
}
