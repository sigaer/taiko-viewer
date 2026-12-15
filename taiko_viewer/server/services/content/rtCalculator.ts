import { createError } from 'h3';
import { publishedCalculator } from '../../infrastructure/da2/constants.ts';
import type { RtCalculatorPayload } from '../../../utils/rtCalculator';
import { buildV1RtCharts } from '../../../utils/rtCalculatorCatalog';

export async function getRtCalculatorPayload(songId: number): Promise<RtCalculatorPayload> {
  const { song, ratingEntries, constTable, v2 } = await publishedCalculator(songId);
  if (!song) throw createError({ statusCode: 404, statusMessage: '歌曲不存在' });
  const id = Number(song.id);
  return {
    song: { id, title: song.song_name, titleJa: song.song_name_jp || song.song_name },
    v1: buildV1RtCharts({ const_table: constTable, songs: ratingEntries }, id),
    v2,
    v2Unavailable: false,
  };
}
