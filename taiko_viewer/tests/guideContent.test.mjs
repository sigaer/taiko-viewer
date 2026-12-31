import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildPagesData, guideRows } from '../scripts/rework/pages-data.mjs';

// Use the actual service, including the cache and both localization layers.
// Supply synthetic datasets and an in-memory upstream instead of a database or network.
async function service(fetch) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const fixtures = {
    './songs': 'export const getSongCatalog = async () => songs;',
    './runtime': 'export const getGuideCacheTtlMs = () => 60000; export const getContentRuntimePaths = () => ({ guideApiBase: "fixture" });',
    '../../infrastructure/da2/guide-cache.ts': 'export const readGuideTag = async () => null; export const saveGuideTag = async () => {};'
  };
  const result = await build({
    absWorkingDir: root, entryPoints: ['server/services/content/guide.ts'],
    alias: { '~': root }, bundle: true, platform: 'node', format: 'cjs', write: false, packages: 'external',
    plugins: [{ name: 'guide-fixtures', setup(api) {
      api.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(fixtures, path) ? { path, namespace: 'fixture' } : null);
      api.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: fixtures[path] }));
    } }]
  });
  const mod = { exports: {} };
  new Function('module', 'require', '$fetch', 'songs', result.outputFiles[0].text)(
    mod, createRequire(import.meta.url), fetch, buildPagesData().songs
  );
  return mod.exports;
}

test('regional summaries and details agree while raw export and the other language remain unchanged', async () => {
  const calls = [];
  const { getGuidePageContent, getGuideTagItemsContent } = await service(async (path, { params }) => {
    calls.push(params.levelTag);
    assert.equal(path, '/music/musicDetailList');
    return { data: guideRows(params.difficultyType, params.level, params.levelTag) };
  });
  for (const region of ['cn', 'jp', 'asia', 'kr']) {
    for (const lang of ['ja-JP', 'zh-CN']) {
      const jp = lang === 'ja-JP';
      const page = await getGuidePageContent(4, 10, lang, region);
      assert.equal(page.editorialIncomplete, false);
      assert.deepEqual(page.tags.slice(0, 7).map(tag => tag.count), [2, 3, 45, 5, 6, 7, 0]);
      assert.equal(page.summary.total, 68 + page.summary.unrated);
      assert.equal(page.tags[7].label, jp ? '未評価' : '待评价');
      const details = await getGuideTagItemsContent(4, 10, 3, lang, region);
      assert.equal(details.items.length, page.summary.strong);
      assert.equal(details.items[0].tag, jp ? '高速、複合' : '高速、复合');
      assert.ok(details.items[0].title.startsWith(jp ? 'テスト譜面' : '合成攻略曲'));
      if (jp) assert.match(details.items[0].feature, /[ぁ-ん]/);
    }
  }
  const japanese = await getGuideTagItemsContent(4, 10, 3, 'ja');
  const raw = await getGuideTagItemsContent(4, 10, 3, 'zh');
  assert.equal(japanese.items[0].original, raw.items[0].feature);
  assert.equal(raw.items[0].original, undefined);
  assert.equal(raw.items[0].tag, '高速、复合');
  assert.equal(calls.length, 14);
});

test('a failed rating group remains playable and a retry restores only its matching charts', async () => {
  let failed = true;
  const { getGuidePageContent, getGuideTagItemsContent } = await service(async (_, { params }) => {
    if (failed && params.levelTag === 3) throw new Error('offline');
    return { data: guideRows(params.difficultyType, params.level, params.levelTag) };
  });
  const before = await getGuidePageContent(4, 10, 'ja', 'jp');
  assert.equal(before.editorialIncomplete, true);
  assert.equal(before.summary.strong, 0);
  assert.equal(before.summary.unrated, 45);
  const unrated = await getGuideTagItemsContent(4, 10, 8, 'ja', 'jp');
  assert.ok(unrated.items.every(row => row.course === 4 && !row.feature && !row.original));
  failed = false;
  const after = await getGuidePageContent(4, 10, 'ja', 'jp');
  assert.equal(after.editorialIncomplete, false);
  assert.equal(after.summary.total, before.summary.total);
  assert.equal(after.summary.strong, 45);
  assert.equal(after.summary.unrated, 0);
});
