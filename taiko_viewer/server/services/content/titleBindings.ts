import type { TitleCatalogItem } from '../../../types/content.ts';

type Binding = {
  official_title_id: number;
  title_name: string;
  rarity: number;
  complete: boolean;
  song_ids: number[];
};
export type TitleRelations = { schema_version: number; title_bindings: Binding[] };

// A new official release may be visible before its relations. Never match a
// reused ID, an ambiguous binding, or a partial group of required songs.
export function attachTitleSongs(titles: TitleCatalogItem[], document: TitleRelations) {
  if (document?.schema_version !== 2 || !Array.isArray(document.title_bindings)) return titles;
  const byId = new Map<number, Binding | null>();
  for (const binding of document.title_bindings) {
    const id = binding?.official_title_id;
    if (Number.isSafeInteger(id) && id > 0) byId.set(id, byId.has(id) ? null : binding);
  }
  return titles.map(title => {
    const row = byId.get(title.id);
    if (row?.complete !== true || row.title_name !== title.name || row.rarity !== title.rarity ||
        !Array.isArray(row.song_ids) || !row.song_ids.length ||
        !row.song_ids.every(id => Number.isSafeInteger(id) && id > 0)) return title;
    return { ...title, songIds: [...new Set(row.song_ids)] };
  });
}
