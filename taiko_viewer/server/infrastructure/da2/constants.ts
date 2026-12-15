import { readPublishedSong, songKey } from './catalog.ts';
import { transaction, type Tx } from './connection.ts';
import type { V2ConstantsItem } from '../../../types/content';

const header =
  'id,title,difficulty,totalNotes,sub_constant_1,main_constant,sub_constant_2,stamina,handspeed,burst,complex,rhythm';

/** Consume the published, already reconciled V2 export. No upstream fetch or on-disk source cache. */
type Publication = {rows:V2ConstantsItem[]; generatedAt:string; fetchedAt:string; stale:boolean};
let last: {key:string; data:Publication} | undefined;

export function publishedConstants(songId?: number) {
  return transaction('catalog', (sql, run) => readConstants(sql, run, songId));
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
  const [source] = await sql`SELECT d.row_count, d.byte_size, r.revision, r.created_at, i.attributes
    FROM catalog.dataset d JOIN catalog.release r USING(run_id)
    JOIN catalog.item i USING(run_id,name)
    WHERE d.run_id=${run} AND d.name='constants_id_v2.csv' AND i.ordinal=0`;
  if (
    !source ||
    source.row_count < 2 ||
    source.row_count > 100001 ||
    !(Number(source.byte_size) > 0) ||
    Number(source.byte_size) > 32 * 1024 * 1024 ||
    !Array.isArray(source.attributes) ||
    source.attributes.join(',') !== header
  ) {
    throw Error('Invalid V2 revision');
  }
  const key = [run,source.revision].join('/');
  const single = songId !== undefined;
  if (!single && source.revision && last?.key === key) return last.data;
  const charts = single
    ? await sql`SELECT c.*, s.attributes->>'shelf_status' AS shelf_status
        FROM catalog.item i JOIN catalog.v2_chart c USING(run_id,ordinal)
        JOIN catalog.item s ON s.run_id=i.run_id AND s.name='song_data.json' AND s.song_id=i.song_id
        WHERE i.run_id=${run} AND i.name='constants_id_v2.csv' AND i.song_id=${songKey(sql,run,songId)}
        ORDER BY c.ordinal`
    : await sql`SELECT c.*, s.attributes->>'shelf_status' AS shelf_status
        FROM catalog.v2_chart c JOIN catalog.item s
          ON s.run_id=c.run_id AND s.name='song_data.json' AND s.song_id=c.song_id::text
        WHERE c.run_id=${run} ORDER BY c.ordinal LIMIT 100001`;
  if (!single && charts.length !== source.row_count - 1) throw Error('Incomplete V2 export');
  if (!single && !charts.some(chart => chart.shelf_status === '0')) throw Error('Missing on-shelf V2 charts');
  const seen = new Set<string>();
  const rows: V2ConstantsItem[] = charts.map((chart, index) => {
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
      (single ? chart.ordinal < 1 : chart.ordinal !== index + 1) ||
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
      id: chart.song_id,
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
