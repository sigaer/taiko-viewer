import { catalogDataset } from '../../infrastructure/da2/catalog.ts';
import { buildSongAliasIndex, type SongAliasIndex } from './songSearch';

let published: { rows: unknown[]; index: SongAliasIndex } | undefined;

// A release can contain songs with no search aliases. Numeric legacy IDs
// are supplied separately by da2_slim.song_external_id.
export const getSongAliasIndex = async (): Promise<SongAliasIndex> => {
  const { rows } = await catalogDataset('song_alias.json', 4 * 1024 * 1024, 20000);
  if (published?.rows !== rows) published = { rows, index: buildSongAliasIndex(rows) };
  return published.index;
};
