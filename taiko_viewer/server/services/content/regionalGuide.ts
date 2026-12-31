import type { GuideTagItemsPayload, GuideTagItem, SongCatalogItem } from '../../../types/content';
import { chartCollection } from './regionCharts.ts';
import type { ArcadeRegion } from '../../../utils/arcadeRegion.ts';
import { genreKey } from '../../../utils/rework/catalog.ts';
import { guideCopy, mainNoteCount } from './guideCopy.ts';

export const UNRATED = 8;
function chartRow(song: SongCatalogItem, course: number, tagId: number, locale: string, level: number, original?: GuideTagItem): GuideTagItem {
  const ja = locale === 'ja';
  const number = song.max_combo?.[course - 1];
  const notes = original?.noteCount || (Number(number) > 0 ? String(number) : '');
  return {
    rowKey: [tagId, song.id, course].join('-'),
    id: Number(song.id), course, genre: genreKey(song.type) ?? undefined,
    title: (ja && song.song_name_jp) || song.song_name,
    bpm: original?.bpm || String(song.bpm || '—'),
    category: String(song.type || '—'), noteCount: notes || '—',
    ...guideCopy(original, course === 5 ? 4 : course, level, locale)
  };
}

// The editorial source puts both Oni and Ura in difficulty 4. Only attach a
// comment to a unique course with the same published star and note count.
export function regionalGuide(songs: readonly SongCatalogItem[], region: ArcadeRegion, difficulty: number,
  level: number, locale: string, upstream: GuideTagItemsPayload[], unratedLabel: string) {
  const charts = chartCollection(songs, region);
  const courses = difficulty === 4 ? [4, 5] : [difficulty];
  const remaining = new Map<string, { song: SongCatalogItem; course: number }>();
  for (const song of charts.byId.values()) for (const course of courses) {
    if (charts.star(song, course) === level) remaining.set(song.id + '/' + course, { song, course });
  }
  const result = upstream.map(payload => {
    const items: GuideTagItem[] = [];
    for (const row of payload.items) {
      const main = mainNoteCount(row.noteCount);
      if (!main) continue;
      const candidates = courses.map(course => remaining.get(row.id + '/' + course))
        .filter(candidate => candidate &&
          Number(candidate.song.max_combo?.[candidate.course - 1]) === main);
      const candidate = candidates.length === 1 ? candidates[0] : null;
      if (!candidate) continue;
      remaining.delete(row.id + '/' + candidate.course);
      items.push(chartRow(candidate.song, candidate.course, payload.tagId, locale, level, row));
    }
    return { ...payload, items };
  });
  result.push({
    difficulty, level, tagId: UNRATED, tagLabel: unratedLabel,
    items: [...remaining.values()].map(({ song, course }) => chartRow(song, course, UNRATED, locale, level))
  });
  return result;
}
