import type { V1ConstantsItem } from "~/types/content";
import { getRatingEntries, getSongCatalog } from "./songs";
import { getSongAliasIndex } from "./songAliases";
import { findMatchedAlias, normalizeSearchText, songAliases } from "./songSearch";
import { chartCollection } from "./regionCharts";
import { isArcadeRegion } from "../../../utils/arcadeRegion.ts";
import { buildV1ConstantsRows, queryV1Constants, type V1ConstantsQuery } from "~/utils/v1Constants";

// Rebuilt only when the rating catalogue or the song catalogue is replaced.
let cache: { entries: unknown; songs: unknown; rows: V1ConstantsItem[] } | undefined;

export const getV1ConstantsPayload = async (query: V1ConstantsQuery & { region?: unknown } = {}) => {
  const [entries, songs] = await Promise.all([getRatingEntries(), getSongCatalog()]);
  if (cache?.entries !== entries || cache.songs !== songs) {
    cache = { entries, songs, rows: buildV1ConstantsRows(entries as Record<string, unknown>[], songs) };
  }
  const charts = isArcadeRegion(query.region) ? chartCollection(songs, query.region) : null;
  const rows = charts ? cache.rows.filter(row => charts.chartStar(row.id, row.difficulty)) : cache.rows;
  const keyword = normalizeSearchText(query.keyword);
  if (!keyword) return queryV1Constants(rows, query);
  const aliasIndex = await getSongAliasIndex();
  const byId = new Map(songs.map((song) => [Number(song.id), song]));
  return queryV1Constants(rows, query, (id) => findMatchedAlias(songAliases(byId.get(id) ?? { id }, aliasIndex), keyword));
};
