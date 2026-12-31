import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { japaneseConditions, referenceTitles } from '../server/services/content/titleConditions.ts';
import { titleCategory, titleMatchesKeyword } from '../utils/rework/titles.ts';

const read = (path: string) => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'));
const song = { id: 12, song_name: '歌曲', song_name_jp: '楽曲' };
const cell = (html: string) => ({ tag: 'td', html });
const row = (condition: string) => ({ cells: [cell(''), cell('Drum &amp; Bass'), cell(condition)] });

test('reference text is never treated as markup or official assets, even for shared names', () => {
  const anchor = '<a href="https://wikiwiki.jp/taiko-fumen/収録曲/おに/楽曲"><span>楽曲(裏)</span></a>';
  const doc = { rows: [
    row(anchor + 'をフルコンボ'),
    row(anchor + 'をドンダフルコンボ'),
    row('<a href="https://example.com/other">楽曲</a>をクリア')
  ] };
  const zh = referenceTitles(doc, [song], 'zh');
  const ja = referenceTitles(doc, [song], 'ja');
  assert.equal(ja.total, 3);
  assert.equal(zh.titles[0].condition, '全连《楽曲(裏)》');
  assert.equal(ja.titles[0].condition, '楽曲(裏)をフルコンボ');
  assert.equal(zh.titles[0].name, 'Drum & Bass');
  assert.ok(zh.titles.every(item => item.rarity === 0 && item.id < 0));
  assert.deepEqual(zh.titles.map(item => item.songIds), [[12], [12], []]);
  assert.deepEqual(zh.titles.map(titleCategory), ['fullCombo', 'allPerfect', 'clear']);
  assert.deepEqual(zh.titles.map(titleCategory), ja.titles.map(titleCategory));
  assert.ok(titleMatchesKeyword(zh.titles[0], 'フルコンボ'));
  assert.deepEqual(referenceTitles(doc, [song, { ...song, id: 17 }], 'zh').titles[0].songIds, []);
});

test('every current international condition has a translation and template numbers are stable', () => {
  const reference = read('assets/data/title_wikitable.json');
  const translated = referenceTitles(reference, [], 'zh');
  assert.ok(translated.total > 800);
  assert.deepEqual(translated.titles.filter(row => row.condition && !row.originalCondition).map(row => row.name), []);
  for (const lang of ['zh', 'ja']) {
    const dictionary = read('server/services/content/titleConditions.' + lang + '.json');
    const params = (v: string) => [...(v.match(/\{\d+\}/g) ?? [])].sort();
    for (const [key, value] of Object.entries(dictionary as Record<string, string>)) assert.deepEqual(params(key), params(value), key);
  }
});

test('official Chinese rules retain exact song IDs, names and raw search terms in Japanese', () => {
  const base = { id: 10, rarity: 42, name: '称号', songIds: [12], condition: '在魔王难度下，全连歌曲《歌曲》' };
  const data = { total: 2, titles: [base, { ...base, condition: '未录入的条件' }] };
  const translated = japaneseConditions(data, [song]);
  assert.deepEqual(translated.titles[0], { ...base, condition: '《楽曲》をおにでフルコンボ', originalCondition: base.condition });
  assert.equal(translated.titles[1], data.titles[1]);
  assert.ok(titleMatchesKeyword(translated.titles[0], '歌曲'));
  assert.equal(titleCategory(translated.titles[0]), titleCategory(base));
  assert.equal(base.condition, '在魔王难度下，全连歌曲《歌曲》');
});
