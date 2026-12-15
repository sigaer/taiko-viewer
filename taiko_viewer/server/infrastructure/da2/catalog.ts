import { transaction } from './connection.ts';

type Dataset = 'title_catalog_cache.json' | 'progress-options-v1' | 'song_data.json' | 'song_alias.json' | 'rating_structured_with_ids.json';

/** Files are immutable import identifiers. Only metadata and ordered SQL rows are readable. */
export function catalogDataset<T = Record<string, unknown>>(name: Dataset, maxBytes: number, maxRows: number) {
  return transaction('catalog', async (sql, run) => {
    const [source] = await sql`SELECT row_count,digest,byte_size FROM catalog.dataset
      WHERE run_id=${run} AND name=${name}`;
    if (!source || source.row_count < 1 || Number(source.byte_size) < 1 || Number(source.byte_size) > maxBytes || source.row_count > maxRows)
      throw Error('Missing or oversized catalog dataset');
    const rows = await sql`SELECT ordinal,attributes FROM catalog.item
      WHERE run_id=${run} AND name=${name} ORDER BY ordinal LIMIT ${maxRows + 1}`;
    if (rows.length !== source.row_count || rows.some((row, index) => row.ordinal !== index))
      throw Error('Incomplete catalog dataset');
    if (name === 'song_data.json' && (
      rows.some(({attributes: song}) => !Number.isInteger(Number(song?.id)) || !['0','1','2'].includes(String(song?.shelf_status))) ||
      !rows.some(({attributes: song}) => Number(song.shelf_status) === 0) ||
      new Set(rows.map(row => Number(row.attributes.id))).size !== rows.length
    )) throw Error('Invalid song catalog');
    if (name === 'rating_structured_with_ids.json' &&
        (rows.length < 2 || !Object.keys(rows[0].attributes?.const_table?.const_to_score ?? {}).length))
      throw Error('Incomplete rating catalog');
    return { digest: String(source.digest), rows: rows.map((row) => row.attributes as T) };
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

export function publicChart(id:number) {
  return transaction('catalog',async(sql,run)=>{
    const rows=await sql`SELECT attributes->>'tja_path' AS path, attributes->>'resource_source' AS source
      FROM catalog.item WHERE run_id=${run} AND name='song_data.json' AND attributes->>'id'=${String(id)} LIMIT 2`;
    return rows.length===1?rows[0]:null;
  });
}
