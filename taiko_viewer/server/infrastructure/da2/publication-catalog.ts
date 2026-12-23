import { createHash } from 'node:crypto';
import { createError } from 'h3';
import { transaction, type Tx } from './connection.ts';

const exposed = new Map(
  [
    'song_data',
    'song_alias',
    'rating_structured_with_ids',
    'region_map',
    'music_donda_list',
    'song_difficulty',
    'song_score',
    'taiko_goku_onis',
    'grade_dojo_nijiiro_2025_simple',
    'grade_dojo_nijiiro_history_simple',
    'analyze_result_filtered',
    'tja_note_counts',
    'city',
  ].map((n) => [n, n + '.json']),
);
exposed.set('song_data_with_roll', 'song_data.json');
exposed.set('twso', 'twso_data.json');

type SongPublication = {
  key: string;
  bytes: Buffer;
  digest: string;
  size: number;
  updatedAt: string;
};
let songCache: SongPublication | undefined;
let ratingCache: SongPublication | undefined;

function songPublicationFromRows(rows: Array<{attributes:unknown}>, release:any, run:string): SongPublication {
  const attrs = rows.map(row => row.attributes);
  const bytes = Buffer.from(JSON.stringify(attrs));
  return {
    key: [run,String(release.revision)].join('/'),
    bytes,
    digest: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length,
    updatedAt: new Date(release.created_at).toISOString(),
  };
}

function ratingPublicationFromDocument(document: unknown, release:any, run:string): SongPublication {
  const bytes = Buffer.from(JSON.stringify(document));
  return {
    key: [run,String(release.revision)].join('/'),
    bytes,
    digest: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length,
    updatedAt: new Date(release.created_at).toISOString(),
  };
}

/** Rebuilt once per release, like the songs it is published with. */
async function readRatingPublication(sql: Tx, release: any, run: string) {
  const key = [run,String(release.revision)].join('/');
  if (ratingCache?.key !== key) {
    const [rating] = await sql`SELECT document FROM da2_catalog.rating_document`;
    if (!rating?.document) return undefined;
    ratingCache = ratingPublicationFromDocument(rating.document, release, run);
  }
  return ratingCache;
}

export async function catalogManifest(origin: string) {
  return transaction('catalog', async (sql, run) => {
    const [release] = await sql`SELECT revision,created_at FROM catalog.release WHERE run_id=${run}`;
    if (!release) throw Error('Missing catalog release');
    const songKeyValue = [run,String(release.revision)].join('/');
    let song = songCache?.key === songKeyValue ? songCache : undefined;
    if (!song) {
      const rows = await sql`SELECT attributes FROM da2_slim.song_data_item ORDER BY ordinal`;
      if (!rows.length) throw Error('Missing public dataset song_data');
      song = songPublicationFromRows(rows, release, run);
      songCache = song;
    }
    const regular = [...new Set(exposed.values())].filter(name =>
      name !== 'song_data.json' && name !== 'rating_structured_with_ids.json');
    const rows =
      await sql`SELECT name,digest,byte_size,updated_at FROM da2_catalog.shared_dataset
      WHERE name IN ${sql(regular)}`;
    const byName = new Map(rows.map((r) => [String(r.name), r]));
    const result: Record<string, Record<string, string | number>> = {};
    for (const [id, filename] of exposed) {
      if (filename === 'song_data.json') {
        result[id] = {
          filename,
          size: song.size,
          sha256: song.digest,
          updatedAt: song.updatedAt,
          url: origin + '/api/taiko/data/' + id,
        };
        continue;
      }
      if (filename === 'rating_structured_with_ids.json') {
        const publication = await readRatingPublication(sql, release, run);
        if (!publication) throw Error('Missing public dataset ' + id);
        result[id] = {
          filename,
          size: publication.size,
          sha256: publication.digest,
          updatedAt: publication.updatedAt,
          url: origin + '/api/taiko/data/' + id,
        };
        continue;
      }
      const row = byName.get(filename);
      if (!row || Number(row.byte_size) < 1) throw Error('Missing public dataset ' + id);
      result[id] = {
        filename,
        size: Number(row.byte_size),
        sha256: row.digest,
        updatedAt: new Date(row.updated_at).toISOString(),
        url: origin + '/api/taiko/data/' + id,
      };
    }
    return result;
  });
}

async function songPublication() {
  return transaction('catalog', async (sql, run) => {
    const [release] = await sql`SELECT revision,created_at FROM catalog.release WHERE run_id=${run}`;
    if (!release) throw Error('Missing catalog release');
    const key = [run,String(release.revision)].join('/');
    if (songCache?.key === key) return songCache;
    const rows = await sql`SELECT attributes FROM da2_slim.song_data_item ORDER BY ordinal`;
    if (!rows.length) throw createError({ statusCode: 404, statusMessage: 'Dataset not published' });
    songCache = songPublicationFromRows(rows, release, run);
    return songCache;
  });
}

async function ratingPublication() {
  return transaction('catalog', async (sql, run) => {
    const [release] = await sql`SELECT revision,created_at FROM catalog.release WHERE run_id=${run}`;
    const rating = release && await readRatingPublication(sql, release, run);
    if (!rating) throw createError({ statusCode: 404, statusMessage: 'Dataset not published' });
    return rating;
  });
}

async function dataset(filename: string) {
  return transaction('catalog', async (sql, run) => {
    const [row] =
      await sql`SELECT original_bytes,digest FROM da2_catalog.shared_dataset WHERE name=${filename}
        AND byte_size BETWEEN 1 AND 67108864`;
    if (!row) throw createError({ statusCode: 404, statusMessage: 'Dataset not published' });
    const bytes = Buffer.from(row.original_bytes);
    if (createHash('sha256').update(bytes).digest('hex') !== row.digest)
      throw Error('Inconsistent catalog digest');
    return bytes;
  });
}

export function publicDataset(id: string) {
  const filename = exposed.get(id);
  if (!filename) throw createError({ statusCode: 400, statusMessage: 'Invalid dataset' });
  if (filename === 'song_data.json') return songPublication().then(song => song.bytes);
  if (filename === 'rating_structured_with_ids.json') return ratingPublication().then(rating => rating.bytes);
  return dataset(filename);
}

export async function titleData(id: 'title_wikitable' | 'title_wikitable_cn' | 'title_song_relations') {
  return JSON.parse((await dataset(id + '.json')).toString('utf8'));
}

export async function branchAudio<T>(): Promise<T> {
  return JSON.parse((await dataset('branch_audio_manifest.json')).toString('utf8'));
}

export function openQuota(subject: string, api: string, limit: number) {
  if (!Number.isSafeInteger(limit) || limit < 1 || !api || api.length > 120)
    throw createError({ statusCode: 400 });
  return transaction('product', async (sql, run) => {
    const [row] =
      await sql`INSERT INTO product.web_taiko_open_api_daily_usage AS u(run_id,ip_address,api_name,day_key,request_count)
     VALUES(${run},${subject},${api},(now() AT TIME ZONE 'UTC')::date,1)
     ON CONFLICT(run_id,ip_address,api_name,day_key) DO UPDATE SET request_count=u.request_count+1
     WHERE u.request_count<${limit} RETURNING request_count`;
    return row ? Number(row.request_count) : 0;
  });
}
