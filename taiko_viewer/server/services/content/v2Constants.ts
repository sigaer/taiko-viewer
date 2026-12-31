import type {
  SongCatalogItem,
  V2ConstantsDifficulty,
  V2ConstantsItem,
  V2ConstantsPayload,
  V2ConstantsSortKey
} from "~/types/content";
import { chartCollection } from "./regionCharts";
import { isArcadeRegion } from "../../../utils/arcadeRegion.ts";
import { getSongCatalog } from "./songs";
import { getSongAliasIndex } from "./songAliases";
import { findMatchedAlias, normalizeSearchText, songAliases } from "./songSearch";
import { filterByConstantRange, normalizeConstantRange } from "~/utils/rework/constantQuery";

import { publishedConstants } from "../../infrastructure/da2/constants.ts";
import { DIFFICULTY_ORDER } from "./v2ConstantsModel";
export { buildV2ConstantsRows } from "./v2ConstantsModel";

export type V2ConstantsCsvDataset = {
  body: string;
  filename: string;
  generatedAt: string;
  fetchedAt: string;
  stale: boolean;
};

export type V2ConstantsQuery = {
  lang?: unknown;
  region?: unknown;
  keyword?: unknown;
  difficulty?: unknown;
  page?: unknown;
  pageSize?: unknown;
  sortBy?: unknown;
  sortOrder?: unknown;
  /** Range filter (optional): value column, inclusive bounds; see utils/rework/constantQuery.ts. */
  dimension?: unknown;
  min?: unknown;
  max?: unknown;
};

const DEFAULT_PAGE_SIZE = 50;
const PAGE_SIZE_OPTIONS = new Set([25, 50, 100]);
const DIFFICULTY_RANK = new Map(DIFFICULTY_ORDER.map((difficulty, index) => [difficulty, index]));
const SORT_KEYS = new Set<V2ConstantsSortKey>([
  "id",
  "songName",
  "difficulty",
  "totalNotes",
  "subConstant1",
  "mainConstant",
  "subConstant2",
  "stamina",
  "handspeed",
  "burst",
  "complex",
  "rhythm"
]);

const parsePositiveInteger = (value: unknown, fallback: number) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

export const getV2ConstantsRowsSnapshot = async () => {
  return publishedConstants();
};

export const getSongV2ConstantsPayload = async (songId: number) => {
  return { items: (await publishedConstants(songId)).rows };
};

const escapeCsvCell = (value: unknown) => {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export const serializeV2Constants = (snapshot: Awaited<ReturnType<typeof getV2ConstantsRowsSnapshot>>): V2ConstantsCsvDataset => {
  const rows = [...snapshot.rows].sort((left, right) => {
    const idDiff = left.id - right.id;
    if (idDiff !== 0) {
      return idDiff;
    }
    return (
      Number(DIFFICULTY_RANK.get(left.difficulty) || 0) -
      Number(DIFFICULTY_RANK.get(right.difficulty) || 0)
    );
  });
  const header = [
    "id",
    "title",
    "difficulty",
    "totalNotes",
    "sub_constant_1",
    "main_constant",
    "sub_constant_2",
    "stamina",
    "handspeed",
    "burst",
    "complex",
    "rhythm"
  ];
  const lines = rows.map((row) =>
    [
      row.id,
      row.songName,
      row.difficulty,
      row.totalNotes,
      row.subConstant1,
      row.mainConstant,
      row.subConstant2,
      row.stamina,
      row.handspeed,
      row.burst,
      row.complex,
      row.rhythm
    ]
      .map(escapeCsvCell)
      .join(",")
  );
  return {
    body: [header.join(","), ...lines].join("\n") + "\n",
    filename: "constants_id_v2.csv",
    generatedAt: snapshot.generatedAt,
    fetchedAt: snapshot.fetchedAt,
    stale: snapshot.stale
  };
};

export const getV2ConstantsCsvDataset = async () => serializeV2Constants(await getV2ConstantsRowsSnapshot());

const compareRows = (
  left: V2ConstantsItem,
  right: V2ConstantsItem,
  sortBy: V2ConstantsSortKey,
  direction: number
) => {
  let primary = 0;
  if (sortBy === "songName") {
    primary = left.songName.localeCompare(right.songName, "zh-Hans-CN");
  } else if (sortBy === "difficulty") {
    primary =
      Number(DIFFICULTY_RANK.get(left.difficulty) || 0) -
      Number(DIFFICULTY_RANK.get(right.difficulty) || 0);
  } else {
    primary = Number(left[sortBy]) - Number(right[sortBy]);
  }
  if (primary !== 0) {
    return primary * direction;
  }
  const idDiff = left.id - right.id;
  if (idDiff !== 0) {
    return idDiff;
  }
  return (
    Number(DIFFICULTY_RANK.get(left.difficulty) || 0) -
    Number(DIFFICULTY_RANK.get(right.difficulty) || 0)
  );
};

// Catalogue songs by id, rebuilt only when the catalogue array changes (it is replaced when the file changes).
const songsByIdCache = new WeakMap<SongCatalogItem[], Map<number, SongCatalogItem>>();
const songsById = (songs: SongCatalogItem[]) => {
  let map = songsByIdCache.get(songs);
  if (!map) {
    map = new Map(songs.map((song) => [Number(song.id), song]));
    songsByIdCache.set(songs, map);
  }
  return map;
};

export const getV2ConstantsPayload = async (
  query: V2ConstantsQuery = {}
): Promise<V2ConstantsPayload> => {
  const keyword = String(query.keyword || "").trim().toLowerCase();
  const difficultyRaw = String(query.difficulty || "").trim().toLowerCase();
  const difficulty = DIFFICULTY_ORDER.includes(difficultyRaw as V2ConstantsDifficulty)
    ? (difficultyRaw as V2ConstantsDifficulty)
    : null;
  const page = parsePositiveInteger(query.page, 1);
  const requestedPageSize = parsePositiveInteger(query.pageSize, DEFAULT_PAGE_SIZE);
  const pageSize = PAGE_SIZE_OPTIONS.has(requestedPageSize) ? requestedPageSize : DEFAULT_PAGE_SIZE;
  const requestedSortKey = String(query.sortBy || "id") as V2ConstantsSortKey;
  const sortBy = SORT_KEYS.has(requestedSortKey) ? requestedSortKey : "id";
  const sortOrder = String(query.sortOrder || "asc").toLowerCase() === "desc" ? "desc" : "asc";
  const direction = sortOrder === "desc" ? -1 : 1;

  const range = normalizeConstantRange({ dimension: query.dimension, min: query.min, max: query.max });

  const snapshot = await getV2ConstantsRowsSnapshot();
  const rows = filterByConstantRange(snapshot.rows, range);
  // Preserve substring search and include the exact song behind an older numeric ID.
  const aliasKeyword = keyword ? normalizeSearchText(keyword) : "";
  const regional = isArcadeRegion(query.region);
  const [aliasIndex, catalog] = await Promise.all([
    aliasKeyword ? getSongAliasIndex() : null,
    aliasKeyword || regional || query.lang === 'ja' ? getSongCatalog() : null
  ]);
  const charts = catalog ? chartCollection(catalog, query.region) : null;
  const catalogById = catalog ? songsById(catalog) : null;
  const previousId = /^\d+$/.test(aliasKeyword) ? Number(aliasKeyword) : undefined;
  const matchedAliases = new Map<number, string | null>();
  const aliasOf = (id: number) => {
    if (!catalogById || !aliasIndex) return null;
    if (!matchedAliases.has(id)) {
      const song = catalogById.get(id);
      matchedAliases.set(id, findMatchedAlias(songAliases(song ?? { id }, aliasIndex), aliasKeyword));
    }
    return matchedAliases.get(id) ?? null;
  };
  const filtered: V2ConstantsItem[] = [];
  for (const row of rows) {
    if (difficulty && row.difficulty !== difficulty) continue;
    if (regional && !charts?.chartStar(row.id, row.difficulty)) continue;
    const title = charts?.title(row.id, row.songName, query.lang) ?? row.songName;
    const item = title === row.songName ? row : { ...row, songName: title };
    if (!keyword || String(row.id).includes(keyword) || row.songName.toLowerCase().includes(keyword) ||
        catalogById?.get(row.id)?.song_name_jp?.toLowerCase().includes(keyword) ||
        (previousId && catalogById?.get(row.id)?.legacy_ids?.includes(previousId))) {
      filtered.push(item);
      continue;
    }
    const matchedAlias = aliasOf(row.id);
    if (matchedAlias) filtered.push({ ...item, matchedAlias });
  }
  filtered.sort((left, right) => compareRows(left, right, sortBy, direction));
  const start = (page - 1) * pageSize;

  return {
    total: filtered.length,
    page,
    pageSize,
    generatedAt: snapshot.generatedAt,
    fetchedAt: snapshot.fetchedAt,
    stale: snapshot.stale,
    items: filtered.slice(start, start + pageSize),
    range
  };
};
