import type { SongCatalogItem, RatingContentItem } from '../../../types/content';
import { createHash } from 'node:crypto';
import { transaction, type Tx } from './connection.ts';

type Dataset = 'title_song_relations.json' | 'title_catalog_cache.json' | 'progress-options-v1' | 'song_data.json' | 'song_alias.json' | 'rating_structured_with_ids.json';
type DatasetResult<T> = {digest:string; rows:T[]; releaseRevision?:string};

// Only public datasets are shared. Every hit still checks the active run and
// the published digest. Administrative edits receive their own mutable copy.
const published = new Map<Dataset, { key: string; rows: unknown[]; digest?: string; releaseRevision?: string }>();

export function freezeRows<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freezeRows(child);
  }
  return value;
}

function validateSong(song: SongCatalogItem) {
  if (!Number.isSafeInteger(Number(song?.id)) || Number(song.id) <= 0 ||
      !['0','1','2'].includes(String(song.shelf_status))) throw Error('Invalid song catalog');
}

export function catalogDataset<T = Record<string, unknown>>(name: Dataset, maxBytes: number, maxRows: number): Promise<DatasetResult<T>> {
  if (name === 'song_data.json') return songCatalogDataset<T>(maxBytes, maxRows);
  if (name === 'rating_structured_with_ids.json') return ratingCatalogDataset<T>(maxBytes, maxRows);
  return transaction('catalog', async (sql, run) => {
    const [source] = await sql`SELECT d.row_count,d.digest,d.byte_size,r.revision
      FROM da2_catalog.shared_dataset d JOIN catalog.release r ON r.run_id=${run}
      WHERE d.name=${name}`;
    if (!source || source.row_count < (name === 'song_alias.json' ? 0 : 1) || Number(source.byte_size) < 1 || Number(source.byte_size) > maxBytes || source.row_count > maxRows)
      throw Error('Missing or oversized catalog dataset');
    const key = [run,source.revision,source.digest,source.row_count].join('/');
    const cached = published.get(name);
    if (cached?.key === key) return {digest:String(source.digest), rows:cached.rows as T[]};
    const rows = await sql`SELECT ordinal,attributes FROM da2_catalog.shared_item
      WHERE name=${name} ORDER BY ordinal LIMIT ${maxRows + 1}`;
    if (rows.length !== source.row_count || rows.some((row, index) => row.ordinal !== index))
      throw Error('Incomplete catalog dataset');
    if (name === 'song_data.json') {
      for (const row of rows) validateSong(row.attributes);
      if (!rows.some(({attributes: song}) => Number(song.shelf_status) === 0) ||
          new Set(rows.map(row => Number(row.attributes.id))).size !== rows.length)
        throw Error('Invalid song catalog');
    }
    if (name === 'rating_structured_with_ids.json' &&
        (rows.length < 2 || !Object.keys(rows[0].attributes?.const_table?.const_to_score ?? {}).length))
      throw Error('Incomplete rating catalog');
    const values = freezeRows(rows.map(row => row.attributes as T));
    published.set(name, {key, rows:values});
    return {digest:String(source.digest), rows:values};
  });
}

/** Ratings are published with the songs, under the same release revision. */
async function ratingCatalogDataset<T>(maxBytes: number, maxRows: number): Promise<DatasetResult<T>> {
  return transaction('catalog', async (sql, run) => {
    const [release] = await sql`SELECT revision FROM catalog.release WHERE run_id=${run}`;
    if (!release) throw Error('Missing catalog release');
    const releaseRevision = String(release.revision);
    const key = [run,releaseRevision].join('/');
    const cached = published.get('rating_structured_with_ids.json');
    if (cached?.key === key && typeof cached.digest === 'string')
      return {digest:cached.digest, rows:cached.rows as T[], releaseRevision};
    const rows = await sql`SELECT ordinal,attributes FROM da2_catalog.rating_item
      ORDER BY ordinal LIMIT ${maxRows + 1}`;
    // rating_item.ordinal is bigint and arrives as text.
    if (!rows.length || rows.length > maxRows ||
        rows.some((row, index) => Number(row.ordinal) !== index))
      throw Error('Incomplete or oversized rating catalog');
    const values = freezeRows(rows.map(row => row.attributes as T));
    const meta = values[0] as {const_table?: {const_to_score?: Record<string, unknown>}} | undefined;
    if (!Object.keys(meta?.const_table?.const_to_score ?? {}).length)
      throw Error('Incomplete rating catalog');
    const bytes = Buffer.from(JSON.stringify(values));
    if (bytes.length > maxBytes) throw Error('Oversized rating catalog');
    const digest = createHash('sha256').update(bytes).digest('hex');
    published.set('rating_structured_with_ids.json', {key, rows:values, digest, releaseRevision});
    return {digest, rows:values, releaseRevision};
  });
}

/** Song rows come from the normalized six-table model, never catalog.item. */
async function songCatalogDataset<T>(maxBytes: number, maxRows: number): Promise<DatasetResult<T>> {
  return transaction('catalog', (sql, run) => readSongCatalog<T>(sql, run, maxBytes, maxRows));
}

export async function readSongCatalog<T>(sql: Tx, run: string, maxBytes = 16 * 1024 * 1024, maxRows = 10000): Promise<DatasetResult<T>> {
  const [release] = await sql`SELECT revision FROM catalog.release WHERE run_id=${run}`;
  if (!release) throw Error('Missing catalog release');
  const releaseRevision = String(release.revision);
  const key = [run,releaseRevision].join('/');
  const cached = published.get('song_data.json');
  if (cached?.key === key && typeof cached.digest === 'string')
    return {digest:cached.digest, rows:cached.rows as T[], releaseRevision};
  const rows = await sql`SELECT ordinal,attributes FROM da2_slim.song_data_item
    ORDER BY ordinal LIMIT ${maxRows + 1}`;
  if (!rows.length || rows.length > maxRows ||
      rows.some((row, index) => row.ordinal !== index))
    throw Error('Incomplete or oversized song catalog');
  for (const row of rows) validateSong(row.attributes);
  if (!rows.some(({attributes: song}) => Number(song.shelf_status) === 0) ||
      new Set(rows.map(row => Number(row.attributes.id))).size !== rows.length)
    throw Error('Invalid song catalog');
  const values = freezeRows(rows.map(row => row.attributes as T));
  const bytes = Buffer.from(JSON.stringify(values));
  if (bytes.length > maxBytes) throw Error('Oversized song catalog');
  const digest = createHash('sha256').update(bytes).digest('hex');
  published.set('song_data.json', {key, rows:values, digest, releaseRevision});
  return {digest, rows:values, releaseRevision};
}

export function growthModel() {
  return transaction('catalog', async (sql, run) => {
    const [row] = await sql`SELECT m.model_revision,r.revision FROM catalog.growth_model m
      JOIN catalog.release r USING(run_id) WHERE run_id=${run}`;
    if (!row) throw Error('Missing growth model registration');
    return { modelRevision: String(row.model_revision), catalogRevision: String(row.revision) };
  });
}

// Imported numeric IDs and search aliases are different relations. Keep
// external identifiers in the attributes untouched, including leading zeros.
export function songKey(sql:Tx, run:string, id:number) {
  return sql`COALESCE((SELECT song_id FROM da2_slim.song_external_id
      WHERE namespace='legacy' AND external_id=${String(id)}),${id}::bigint)::text`;
}

export function publishedId(id:number) {
  return transaction('catalog', async (sql,run) => {
    const [row] = await sql`SELECT ${songKey(sql,run,id)} AS id`;
    return Number(row.id);
  });
}

export function publishedIdentities() {
  return transaction('catalog', async (sql,run) => {
    const rows = await sql`SELECT external_id,song_id FROM da2_slim.song_external_id
      WHERE namespace='legacy' AND external_id ~ '^[0-9]+$'`;
    return new Map(rows.map(row => [Number(row.external_id),Number(row.song_id)] as const));
  });
}

export function publishedSong(id: number, ratings = false) {
  return transaction('catalog', (sql, run) => readPublishedSong(sql, run, id, ratings));
}

let byId: { rows: SongCatalogItem[]; map: Map<number, SongCatalogItem> } | undefined;

function songById(rows: SongCatalogItem[]) {
  if (byId?.rows !== rows) byId = { rows, map: new Map(rows.map(song => [Number(song.id), song])) };
  return byId.map;
}

// PostgreSQL numbers every rating row before it can return the first one, which holds the table.
let ratingTable: { key: string; table: Record<string, unknown> } | undefined;

async function readRatingTable(sql: Tx, key: string) {
  if (ratingTable?.key === key) return ratingTable.table;
  const [meta] = await sql`SELECT attributes->'const_table' AS table
      FROM da2_catalog.rating_item WHERE ordinal=0`;
  if (!meta?.table?.const_to_score) throw Error('Incomplete rating table');
  ratingTable = { key, table: freezeRows(meta.table) };
  return ratingTable.table;
}

export async function readPublishedSong(sql: Tx, run: string, id: number, ratings: boolean | 'calculator') {
  // song_data_item numbers every row, so PostgreSQL rebuilds the whole catalog even for one id. Look the song up
  // in the copy already held for this revision; it is read in this transaction, so revisions never mix.
  const [key] = await sql`SELECT ${songKey(sql,run,id)} AS id`;
  const songs = await readSongCatalog<SongCatalogItem>(sql, run);
  const song = songById(songs.rows).get(Number(key.id)) ?? null;
  let ratingEntries: RatingContentItem[] = [];
  if (ratings && song) {
    const entries = await sql`SELECT attributes FROM da2_catalog.rating_item
      WHERE song_id=${Number(song.id)} AND ordinal > 0 ORDER BY ordinal`;
    ratingEntries = entries.map(row => row.attributes as RatingContentItem);
  }
  if (ratings === 'calculator' && song)
    return {song, ratingEntries, constTable: await readRatingTable(sql, [run,songs.releaseRevision].join('/'))};
  return {song, ratingEntries};
}
