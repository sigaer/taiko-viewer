import { postgresMode } from '../../infrastructure/da2/connection.ts';
import { catalogDataset } from '../../infrastructure/da2/catalog.ts';
import type { RtCalculatorPayload } from '../../../utils/rtCalculator';
import { buildV1RtCharts, type RatingConfig, type Entry } from '../../../utils/rtCalculatorCatalog';
import { getSongCatalog } from './songs';
import { getSongV2ConstantsPayload } from './v2Constants';
import { getContentRuntimePaths, readCachedJsonFile } from './runtime';

let cache: { mtimeMs: number; data: RatingConfig } | null = null;

async function getRatingTable(): Promise<RatingConfig> {
  if (postgresMode()) {
    const { rows } = await catalogDataset<unknown>('rating_structured_with_ids.json', 64 * 1024 * 1024, 100000);
    const meta = rows[0] as RatingConfig;
    if (!meta?.const_table?.const_to_score || rows.length < 2) throw Error('Incomplete rating table');
    return { const_table: meta.const_table, songs: rows.slice(1) as Entry[] };
  }
  const current = await readCachedJsonFile<RatingConfig>(cache, getContentRuntimePaths().ratingStructPath);
  cache = current.cache;
  return current.data;
}

export async function getRtCalculatorPayload(songId: number): Promise<RtCalculatorPayload> {
  const songs = await getSongCatalog();
  const song = songs.find(row => Number(row.id) === songId);
  if (!song) throw createError({ statusCode: 404, statusMessage: '歌曲不存在' });
  const [rating, v2] = await Promise.all([
    getRatingTable(),
    postgresMode() ? getSongV2ConstantsPayload(songId) : getSongV2ConstantsPayload(songId).catch(() => null)
  ]);
  return { song: { id: songId, title: song.song_name, titleJa: song.song_name_jp || song.song_name },
    v1: buildV1RtCharts(rating, songId), v2: v2?.items || [], v2Unavailable: v2 === null };
}
