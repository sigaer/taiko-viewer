import { postgresMode } from '../../infrastructure/da2/connection.ts';
import { publishedCalculator } from '../../infrastructure/da2/constants.ts';
import type { RtCalculatorPayload } from '../../../utils/rtCalculator';
import { buildV1RtCharts, type RatingConfig } from '../../../utils/rtCalculatorCatalog';
import { findCatalogSong } from './songs';
import { getSongV2ConstantsPayload } from './v2Constants';
import { getContentRuntimePaths, readCachedJsonFile } from './runtime';

let cache: { mtimeMs: number; data: RatingConfig } | null = null;

async function getRatingTable(): Promise<RatingConfig> {
  const current = await readCachedJsonFile<RatingConfig>(cache, getContentRuntimePaths().ratingStructPath);
  cache = current.cache;
  return current.data;
}

export async function getRtCalculatorPayload(songId: number): Promise<RtCalculatorPayload> {
  const published = postgresMode() ? await publishedCalculator(songId) : null;
  const song = published ? published.song : await findCatalogSong(songId);
  if (!song) throw createError({ statusCode: 404, statusMessage: '歌曲不存在' });
  songId = Number(song.id);
  const [rating, v2] = await Promise.all([
    published ? { const_table: published.constTable, songs: published.ratingEntries } : getRatingTable(),
    published ? {items: published.v2} : getSongV2ConstantsPayload(songId).catch(() => null)
  ]);
  return { song: { id: songId, title: song.song_name, titleJa: song.song_name_jp || song.song_name },
    v1: buildV1RtCharts(rating, songId), v2: v2?.items || [], v2Unavailable: v2 === null };
}
