import { readPublishedSong, readSongCatalog, songKey } from './catalog.ts';
import { transaction, type Tx } from './connection.ts';
import type { SongCatalogItem, V2ConstantsItem } from '../../../types/content';

/** Consume the published, already reconciled V2 export. No upstream fetch or on-disk source cache. */
type Publication = {rows:V2ConstantsItem[]; generatedAt:string; fetchedAt:string; stale:boolean};
let last: {key:string; data:Publication} | undefined;

export function publishedConstants(songId?: number) {
  return transaction('catalog', (sql, run) => readConstants(sql, run, songId));
}

export function publishedOriginalV2() {
  return transaction('catalog', async (sql, run) => {
    const {rows} = await readConstants(sql, run);
    const songs = await readSongCatalog<SongCatalogItem>(sql, run);
    return {rows, songs: songs.rows};
  });
}

// A release may change while a request is running. Read V1 and V2 from
// the same database snapshot so the calculator never mixes revisions.
export function publishedCalculator(songId: number) {
  return transaction('catalog', async (sql, run) => {
    const data = await readPublishedSong(sql, run, songId, 'calculator');
    const v2 = data.song ? (await readConstants(sql, run, Number(data.song.id))).rows : [];
    return { ...data, v2 };
  });
}

async function readConstants(sql: Tx, run: string, songId?: number): Promise<Publication> {
  const [source] = await sql`SELECT r.revision, r.created_at
    FROM catalog.release r WHERE r.run_id=${run}`;
  if (!source) {
    throw Error('Invalid V2 revision');
  }
  const key = [run,source.revision].join('/');
  const single = songId !== undefined;
  if (!single && source.revision && last?.key === key) return last.data;
  const charts = single
    ? await sql`SELECT c.song_id,
          CASE c.course WHEN 3 THEN 'hard' WHEN 4 THEN 'oni' WHEN 5 THEN 'edit' END AS difficulty,
          s.title, c.notes AS total_notes, s.extra->>'shelf_status' AS shelf_status,
          k.sub_constant_1::double precision AS sub_constant_1,
          k.main_constant::double precision AS main_constant,
          k.sub_constant_2::double precision AS sub_constant_2,
          k.stamina::double precision AS stamina,
          k.handspeed::double precision AS handspeed,
          k.burst::double precision AS burst,
          k.complex::double precision AS complex,
          k.rhythm::double precision AS rhythm
        FROM da2_slim.chart c
        JOIN da2_slim.song s ON s.id=c.song_id
        JOIN da2_catalog.chart_constant k ON k.chart_id=c.id
        WHERE c.side='single' AND c.course IN (3,4,5)
          AND c.rating_constant IS NOT NULL AND c.song_id=(${songKey(sql,run,songId)})::bigint
        ORDER BY c.song_id,c.course`
    : await sql`SELECT c.song_id,
          CASE c.course WHEN 3 THEN 'hard' WHEN 4 THEN 'oni' WHEN 5 THEN 'edit' END AS difficulty,
          s.title, c.notes AS total_notes, s.extra->>'shelf_status' AS shelf_status,
          k.sub_constant_1::double precision AS sub_constant_1,
          k.main_constant::double precision AS main_constant,
          k.sub_constant_2::double precision AS sub_constant_2,
          k.stamina::double precision AS stamina,
          k.handspeed::double precision AS handspeed,
          k.burst::double precision AS burst,
          k.complex::double precision AS complex,
          k.rhythm::double precision AS rhythm
        FROM da2_slim.chart c
        JOIN da2_slim.song s ON s.id=c.song_id
        JOIN da2_catalog.chart_constant k ON k.chart_id=c.id
        WHERE c.side='single' AND c.course IN (3,4,5) AND c.rating_constant IS NOT NULL
        ORDER BY c.song_id,c.course LIMIT 100001`;
  if (!single && charts.length > 100000) throw Error('Incomplete V2 export');
  if (!single && !charts.some(chart => chart.shelf_status === '0')) throw Error('Missing on-shelf V2 charts');
  const seen = new Set<string>();
  const rows: V2ConstantsItem[] = charts.map((chart) => {
    const key = [chart.song_id, chart.difficulty].join('/');
    const values = [
      chart.sub_constant_1,
      chart.main_constant,
      chart.sub_constant_2,
      chart.stamina,
      chart.handspeed,
      chart.burst,
      chart.complex,
      chart.rhythm,
    ];
    if (
      !(chart.song_id > 0) ||
      !['0', '1', '2'].includes(chart.shelf_status) ||
      !(chart.total_notes > 0) ||
      !chart.title ||
      !['hard', 'oni', 'edit'].includes(chart.difficulty) ||
      !values.every(Number.isFinite) ||
      seen.has(key)
    )
      throw Error('Invalid V2 chart');
    seen.add(key);
    return {
      // bigint arrives as text; covers, links and the alias lookup need the number.
      id: Number(chart.song_id),
      songName: chart.title,
      difficulty: chart.difficulty,
      totalNotes: chart.total_notes,
      subConstant1: chart.sub_constant_1,
      mainConstant: chart.main_constant,
      subConstant2: chart.sub_constant_2,
      stamina: chart.stamina,
      handspeed: chart.handspeed,
      burst: chart.burst,
      complex: chart.complex,
      rhythm: chart.rhythm,
    };
  });
  // The verified PG release is authoritative. Only the remote cache uses stale
  // for fallback results. No remote fetch took place, so leave fetchedAt empty.
  const data = {rows, generatedAt:new Date(source.created_at).toISOString(), fetchedAt:'', stale:false};
  if (!single && source.revision) {
    rows.forEach(row => Object.freeze(row));
    Object.freeze(rows);
    last = {key, data:Object.freeze(data)};
  }
  return data;
}
