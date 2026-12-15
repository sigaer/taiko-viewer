import { createHash } from 'node:crypto';
import { createError } from 'h3';
import { transaction } from './connection.ts';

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

export async function catalogManifest(origin: string) {
  return transaction('catalog', async (sql, run) => {
    const rows =
      await sql`SELECT name,digest,byte_size,created_at FROM catalog.dataset JOIN catalog.release USING(run_id)
      WHERE run_id=${run} AND name IN ${sql([...new Set(exposed.values())])}`;
    const byName = new Map(rows.map((r) => [String(r.name), r]));
    const result: Record<string, Record<string, string | number>> = {};
    for (const [id, filename] of exposed) {
      const row = byName.get(filename);
      if (!row || Number(row.byte_size) < 1) throw Error('Missing public dataset ' + id);
      result[id] = {
        filename,
        size: Number(row.byte_size),
        sha256: row.digest,
        updatedAt: new Date(row.created_at).toISOString(),
        url: origin + '/api/taiko/data/' + id,
      };
    }
    return result;
  });
}

async function dataset(filename: string) {
  return transaction('catalog', async (sql, run) => {
    const [row] =
      await sql`SELECT original_bytes,digest FROM catalog.dataset WHERE run_id=${run} AND name=${filename}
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
