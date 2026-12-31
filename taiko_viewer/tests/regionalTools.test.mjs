import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { chartCollection } from '../server/services/content/regionCharts.ts';
import { regionalGuide, UNRATED } from '../server/services/content/regionalGuide.ts';

const allowed = { accepted: true, isDeleted: 0, isAsiaBanned: 0, isKrBanned: 0 };
function track(id, flags = {}) {
  return Object.freeze({
    id, song_name: '歌曲' + id, song_name_jp: '楽曲' + id, type: '游戏音乐', shelf_status: 1, level_4: 9,
    max_combo: [0, 0, 0, 600, 800], arcade_availability: { overseas: {
      source: 'https://taiko.wiki/api/song', snapshot_sha256: 'a'.repeat(64), freshness: 'cache',
      status: 'available_candidate', matches: [{ ...allowed, ...flags }], levels: { 4: 10, 5: 10 }
    } }
  });
}
const catalogue = Object.freeze([track(1), track(2, { isKrBanned: 1 }), track(3, { isAsiaBanned: 1 })]);

test('one release can be read across regions and languages without contaminating later lookups', () => {
  for (const [region, n] of [['cn', 0], ['kr', 1], ['jp', 3], ['asia', 2], ['kr', 1]]) {
    const charts = chartCollection(catalogue, region);
    assert.equal(charts.byId.size, n);
    assert.equal(charts.chartStar(1, 'Edit'), n ? 10 : 0);
    assert.equal(charts.chartStar(1, 'Hard'), 0);
    assert.equal(charts.title(1, '歌曲1', 'ja'), n ? '楽曲1' : '歌曲1');
    assert.equal(charts.byTitle(['楽 曲１'], 4)?.id, n ? 1 : undefined);
  }
  assert.equal(chartCollection(catalogue).chartStar(1, 'Oni'), 9);
  assert.equal(chartCollection([...catalogue, track(1)], 'kr').byTitle(['歌曲1'], 4), undefined);
});

test('Oni and Ura require a unique matching note count, star, course and region for editorial tips', () => {
  const row = { id: 1, noteCount: '800', tag: '节奏难、复合', feature: '原攻略' };
  const source = [{ tagId: 2, items: [row, row, { ...row, id: 2 }, { ...row, noteCount: '550' }] }];
  const [tag, remaining] = regionalGuide(catalogue, 'kr', 4, 10, 'ja', source, '未評価');
  assert.equal(tag.items.length, 1);
  assert.deepEqual([tag.items[0].course, tag.items[0].title, tag.items[0].genre], [5, '楽曲1', 'game']);
  assert.equal(tag.items[0].original, row.feature);
  assert.match(tag.items[0].feature, /リズム/);
  assert.equal(remaining.tagId, UNRATED);
  assert.deepEqual(remaining.items.map(i => i.course), [4]);
  assert.equal(regionalGuide(catalogue, 'jp', 4, 9, 'zh', source, '')[0].items.length, 0);
  const branches = [{ tagId: 2, items: [{ ...row, noteCount: '600(800・800)' }] }];
  const [branchTag, branchRest] = regionalGuide(catalogue, 'kr', 4, 10, 'ja', branches, '未評価');
  assert.deepEqual(branchTag.items.map(i => i.course), [4]);
  assert.equal(branchTag.items[0].noteCount, '600(800・800)');
  assert.deepEqual(branchRest.items.map(i => i.course), [5]);
  assert.equal(regionalGuide(catalogue, 'kr', 4, 10, 'zh', [
    { tagId: 2, items: [{ ...row, noteCount: '700(800・600)' }] }
  ], '')[0].items.length, 0);
  const ambiguous = [{ ...track(1), max_combo: [0, 0, 0, 800, 800] }];
  assert.equal(regionalGuide(ambiguous, 'jp', 4, 10, 'zh', source, '')[1].items.length, 2);
  assert.equal(regionalGuide(catalogue, 'kr', 4, 10, 'zh', source, '')[0].items[0].feature, row.feature);
});

async function tools() {
  const root = new URL('../', import.meta.url).pathname;
  const ids = ['歌曲1||Oni', '歌曲2||Edit', '歌曲3||Edit'];
  const data = {
    analyze_result_filtered: { by_bpm: { 180: ids }, by_level: { 9: ids }, by_tag: { '16 oxox': ids },
      song_meta: Object.fromEntries(catalogue.map(({ id, song_name, song_name_jp }) => [song_name, { id, song_name, song_name_jp }])) },
    tja_note_counts: { 歌曲1: { 'Oni|9': { total: 600 } }, 歌曲2: { 'Edit|9': { total: 600 } } }
  };
  const result = await build({
    stdin: { contents: 'export * from "./server/services/tools/chartConfig";export * from "./server/services/tools/noteCount";', resolveDir: root },
    alias: { '~': resolve(root) }, bundle: true, format: 'cjs', platform: 'node', write: false, packages: 'external',
    plugins: [{ name: 'synthetic-release', setup(api) {
      api.onResolve({ filter: /\/(content\/songs|publication-catalog\.ts)$/ }, ({ path }) => ({ path, namespace: 'fixture' }));
      api.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: path.endsWith('/songs')
        ? 'export const getSongCatalog=async ()=>' + JSON.stringify(catalogue)
        : 'export const publicDataset=async (name)=>Buffer.from(JSON.stringify((' + JSON.stringify(data) + ')[name]));' }));
    } }]
  });
  const mod = { exports: {} };
  new Function('module', 'require', result.outputFiles[0].text)(mod, createRequire(import.meta.url));
  return mod.exports;
}

test('Japanese command input, per-region stars and note search use the same titles', async () => {
  const { parseChartConfigQuery, queryChartConfig, queryNoteCount } = await tools();
  assert.equal(parseChartConfigQuery('配置検索 １８０ おに★１０').level, '鬼10');
  assert.equal(parseChartConfigQuery('かんたん ☆５ １２５').level, '梅5');
  assert.equal(parseChartConfigQuery('查配置 16 oxox 180 里10').level, '裏10');
  assert.equal(parseChartConfigQuery('１８０ おに★１１'), null);
  const result = await queryChartConfig('１８０ おに★１０', 'ja', 'kr');
  assert.equal(result.lines.at(-1), '楽曲1 おに');
  assert.equal((await queryChartConfig('oxox 180 裏譜面★１０', 'ja', 'asia')).lines.at(-1), '楽曲2 裏譜面');
  assert.equal((await queryChartConfig('oxox 180 裏10', 'zh', 'asia')).lines.at(-1), '歌曲2 里谱');
  assert.equal((await queryNoteCount(600, 'ja', 'kr')).total, 1);
  assert.equal((await queryNoteCount(600, 'ja', 'asia')).items.at(-1).title, '楽曲2');
  assert.equal((await queryNoteCount(600, 'zh', 'cn')).total, 0);
});
