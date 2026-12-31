import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';

// Substitute the transaction boundary only. The production repository still
// validates the publication and creates the DTO consumed by the table and CSV.
const result = await build({
  entryPoints: ['server/infrastructure/da2/constants.ts'],
  bundle: true, write: false, platform: 'node', format: 'esm',
  plugins: [{name: 'catalog', setup(builder) {
    builder.onResolve({filter: /^\.\/connection\.ts$/}, () => ({path:'db', namespace:'fixture'}));
    builder.onLoad({filter: /^db$/, namespace:'fixture'}, () => ({
      contents: `export const transaction = async (domain, fn) => {
        if (domain !== "catalog") throw Error("Unexpected domain");
        return fn(() => globalThis.publication.shift(), 'run');
      }`
    }));
  }}]
});
const {publishedConstants} = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));
const chart = {
  ordinal: 1, song_id: 1, shelf_status: '0', title: 'Arcade', difficulty: 'oni',
  total_notes: 831, sub_constant_1: 9, main_constant: 10, sub_constant_2: 11,
  stamina: 1, handspeed: 2, burst: 3, complex: 4, rhythm: 5
};
const home = {...chart, ordinal: 2, song_id: 2, shelf_status: '2', title: 'Console'};
const release = {
  row_count: 3, byte_size: 400, created_at: '2026-12-14T09:50:26.959Z',
  attributes: 'id,title,difficulty,totalNotes,sub_constant_1,main_constant,sub_constant_2,stamina,handspeed,burst,complex,rhythm'.split(',')
};

test('verified PostgreSQL V2 release is current without inventing a remote fetch time', async t => {
  t.after(() => { delete globalThis.publication; });
  globalThis.publication = [[release], [chart, home]];
  const snapshot = await publishedConstants();
  assert.equal(snapshot.stale, false);
  assert.equal(snapshot.fetchedAt, '');
  assert.equal(snapshot.generatedAt, release.created_at);
  assert.deepEqual(snapshot.rows.map(r => [r.id, r.difficulty, r.mainConstant]), [[1,'oni',10],[2,'oni',10]]);
});

test('missing, truncated, console-only and inconsistent PG publications fail explicitly', async t => {
  t.after(() => { delete globalThis.publication; });
  for (const [metadata, rows, reason] of [
    [[], [], /Invalid V2 revision/],
    [[release], Array(100001).fill(chart), /Incomplete V2 export/],
    [[release], [{...chart, shelf_status:'2'},home], /Missing on-shelf/],
    [[release], [chart,{...home,shelf_status:null}], /Invalid V2 chart/],
    [[release], [chart,{...home,song_id:1}], /Invalid V2 chart/]
  ]) {
    globalThis.publication = [metadata,rows];
    await assert.rejects(publishedConstants(), reason);
  }
});
