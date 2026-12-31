// A synthetic public release at the SQL boundary. Run the production
// validation, revision caches, model reconciliation and service code.
import { createHash } from 'node:crypto';
import { buildV2ConstantsRows } from '../../server/services/content/v2ConstantsModel.ts';

export function catalogRelease(t, catalog, aliases = []) {
  const state = { revision: 1, catalog, aliases, charts: [], ratings: [] };
  state.publish = (payload, consoleData, supplement) => {
    state.charts = buildV2ConstantsRows(payload, catalog, consoleData, supplement).map((row, index) => ({
      ordinal: index + 1, song_id: row.id, title: row.songName, difficulty: row.difficulty,
      shelf_status: String(catalog.find(song => song.id === row.id).shelf_status),
      total_notes: row.totalNotes, sub_constant_1: row.subConstant1, main_constant: row.mainConstant,
      sub_constant_2: row.subConstant2, stamina: row.stamina, handspeed: row.handspeed,
      burst: row.burst, complex: row.complex, rhythm: row.rhythm,
    }));
    state.revision++;
  };
  globalThis.testCatalogQuery = (parts, run, key) => {
    const query = parts.join('?');
    const meta = { revision: state.revision, byte_size: 500, created_at: '2026-12-14T00:00:00Z' };
    if (query.includes('SELECT r.revision, r.created_at')) return [meta];
    if (query.includes('FROM da2_slim.chart c') && query.includes('da2_catalog.chart_constant'))
      return state.charts.filter(row => !query.includes('AND c.song_id=') || row.song_id === Number(run));
    if (query.includes('SELECT revision FROM catalog.release')) return [{revision: state.revision}];
    if (query.includes('FROM da2_slim.song_data_item')) return catalog.slice(0,run).map((attributes, ordinal) => ({ attributes, ordinal }));
    if (query.startsWith('COALESCE')) return catalog.find(song => song.legacy_ids?.includes(key))?.id ?? key;
    if (query.includes('FROM catalog.dataset') && query.includes('constants_id_v2.csv'))
      return [{ ...meta, row_count: state.charts.length + 1,
        attributes: 'id,title,difficulty,totalNotes,sub_constant_1,main_constant,sub_constant_2,stamina,handspeed,burst,complex,rhythm'.split(',') }];
    if (query.includes('catalog.v2_chart')) return state.charts.filter(row => key === undefined || row.song_id === key);
    if (query.includes('SELECT s.attributes FROM catalog.item'))
      return catalog.filter(song => song.id === key).map(attributes => ({ attributes }));
    if (query.includes('rating_structured_with_ids.json'))
      return state.ratings.filter(row => row.id === Number(key)).map(attributes => ({ attributes }));
    const rows = { 'song_data.json': catalog, 'song_alias.json': state.aliases }[query.includes('da2_catalog.shared_item') ? run : key];
    if (rows && (query.includes('FROM catalog.dataset') || query.includes('FROM da2_catalog.shared_dataset'))) return [{ ...meta, digest: createHash('sha256').update(JSON.stringify(rows)).digest('hex'), row_count: rows.length }];
    if (rows && (query.includes('FROM catalog.item') || query.includes('FROM da2_catalog.shared_item'))) return rows.map((attributes, ordinal) => ({ attributes, ordinal }));
    throw Error('Unexpected catalog query ' + query);
  };
  t.after(() => { delete globalThis.testCatalogQuery; });
  state.plugin = { name: 'catalog-release', setup(builder) {
    builder.onLoad({ filter: /\/da2\/connection\.ts$/ }, () => ({
      contents: `export function transaction(domain, read) {
        if (domain !== 'catalog') throw Error('Unexpected domain');
        return read(globalThis.testCatalogQuery, 'run');
      }`
    }));
  }};
  return state;
}
