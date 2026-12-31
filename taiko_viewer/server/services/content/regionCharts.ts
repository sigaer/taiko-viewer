import type { SongCatalogItem } from '../../../types/content';
import { isArcadeRegion, regionalSong, type ArcadeRegion } from '../../../utils/arcadeRegion.ts';

const courses = new Map(['easy', 'normal', 'hard', 'oni', 'edit'].map((name, i) => [name, i + 1] as const));
export const courseNumber = (course: string) => courses.get(course.toLowerCase()) ?? 0;
const normalize = (title: string) => title.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, '');

// Cache only the selected catalogue revision. The dictionaries contain no account data.
type Collection = ReturnType<typeof build>;
const releases = new WeakMap<readonly SongCatalogItem[], Map<string, Collection>>();
export function chartCollection(songs: readonly SongCatalogItem[], region?: unknown) {
  const market = isArcadeRegion(region) ? region : undefined;
  const key = market ?? 'all';
  let cached = releases.get(songs);
  if (!cached) {
    cached = new Map();
    releases.set(songs, cached);
  }
  if (!cached.has(key)) cached.set(key, build(songs, market));
  return cached.get(key)!;
}

function build(songs: readonly SongCatalogItem[], region?: ArcadeRegion) {
  const byId = new Map<number, SongCatalogItem>();
  const byName = new Map<string, Set<SongCatalogItem>>();
  for (const source of songs) {
    const song = region ? regionalSong(source, region) : source;
    if (region && Number(song.shelf_status) !== 0) continue;
    byId.set(Number(song.id), song);
    for (const title of [song.song_name, song.song_name_jp]) {
      if (!title) continue;
      const key = normalize(title);
      if (!byName.has(key)) byName.set(key, new Set());
      byName.get(key)!.add(song);
    }
  }
  function star(song: SongCatalogItem | undefined, difficulty: number) {
    const value = Number(song?.[`level_${difficulty}` as 'level_4']);
    return Number.isInteger(value) && value > 0 && value <= 10 ? value : 0;
  }
  function byTitle(titles: (string | undefined)[], difficulty: number) {
    for (const title of titles) {
      if (!title) continue;
      const matches = byName.get(normalize(title));
      if (!matches) continue;
      const rows = [...matches].filter(song => star(song, difficulty));
      if (rows.length === 1) return rows[0];
    }
  }
  return {
    byId, byTitle, star,
    chartStar: (id: number, course: string) => star(byId.get(id), courseNumber(course)),
    title: (id: number, fallback: string, lang: unknown) => lang === 'ja' ? byId.get(id)?.song_name_jp || fallback : fallback
  };
}
