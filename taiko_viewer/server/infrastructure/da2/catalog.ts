import type { SongCatalogItem, RatingContentItem } from '../../../types/content';
import { transaction, type Tx } from './connection.ts';

type Dataset = 'title_catalog_cache.json' | 'progress-options-v1' | 'song_data.json' | 'song_alias.json' | 'rating_structured_with_ids.json';

// Only public datasets are shared. Every hit still checks the active run and
// the published digest. Administrative edits receive their own mutable copy.
const published = new Map<Dataset, { key: string; rows: unknown[] }>();

function freezeRows<T>(value: T): T {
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

export function catalogDataset<T = Record<string, unknown>>(name: Dataset, maxBytes: number, maxRows: number) {
  return transaction('catalog', async (sql, run) => {
    const [source] = await sql`SELECT d.row_count,d.digest,d.byte_size,r.revision
      FROM catalog.dataset d JOIN catalog.release r USING(run_id)
      WHERE d.run_id=${run} AND d.name=${name}`;
    if (!source || source.row_count < 1 || Number(source.byte_size) < 1 || Number(source.byte_size) > maxBytes || source.row_count > maxRows)
      throw Error('Missing or oversized catalog dataset');
    const key = [run,source.revision,source.digest,source.row_count].join('/');
    const cached = published.get(name);
    if (cached?.key === key) return {digest:String(source.digest), rows:cached.rows as T[]};
    const rows = await sql`SELECT ordinal,attributes FROM catalog.item
      WHERE run_id=${run} AND name=${name} ORDER BY ordinal LIMIT ${maxRows + 1}`;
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
  return sql`COALESCE((SELECT current_id FROM catalog.song_alias
      WHERE run_id=${run} AND legacy_id=${id}::bigint),${id}::bigint)::text`;
}

export function publishedId(id:number) {
  return transaction('catalog', async (sql,run) => {
    const [row] = await sql`SELECT ${songKey(sql,run,id)} AS id`;
    return Number(row.id);
  });
}

export function publishedIdentities() {
  return transaction('catalog', async (sql,run) => {
    const rows = await sql`SELECT legacy_id,current_id FROM catalog.song_alias WHERE run_id=${run}`;
    return new Map(rows.map(row => [Number(row.legacy_id),Number(row.current_id)] as const));
  });
}

export function publishedSong(id: number, ratings = false) {
  return transaction('catalog', (sql, run) => readPublishedSong(sql, run, id, ratings));
}

export async function readPublishedSong(sql: Tx, run: string, id: number, ratings: boolean | 'calculator') {
  const rows = await sql`SELECT s.attributes FROM catalog.item s
    WHERE s.run_id=${run} AND s.name='song_data.json' AND s.song_id=${songKey(sql,run,id)} LIMIT 2`;
  if (rows.length > 1) throw Error('Ambiguous published song');
  const song = (rows[0]?.attributes ?? null) as SongCatalogItem | null;
  if (song) validateSong(song);
  let ratingEntries: RatingContentItem[] = [];
  if (ratings && song) {
    const entries = await sql`SELECT attributes FROM catalog.item
      WHERE run_id=${run} AND name='rating_structured_with_ids.json' AND song_id=${String(song.id)}
        AND ordinal > 0 ORDER BY ordinal`;
    ratingEntries = entries.map(row => row.attributes as RatingContentItem);
  }
  if (ratings === 'calculator' && song) {
    const [meta] = await sql`SELECT attributes->'const_table' AS table FROM catalog.item
      WHERE run_id=${run} AND name='rating_structured_with_ids.json' AND ordinal=0`;
    if (!meta?.table?.const_to_score) throw Error('Incomplete rating table');
    return {song, ratingEntries, constTable: meta.table};
  }
  return {song, ratingEntries};
}

export async function publicChart(id:number) {
  const { song } = await publishedSong(id);
  return song ? {path:song.tja_path, source:song.resource_source} : null;
}
