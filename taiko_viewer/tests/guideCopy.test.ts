import test from 'node:test';
import assert from 'node:assert/strict';
import type { GuideTagItem } from '../types/content.ts';
import { guideCopy, guideNoteKey, mainNoteCount } from '../server/services/content/guideCopy.ts';
import { guideTerms } from '../server/services/content/guideTerms.ts';
import notes from '../server/services/content/guideNotes.ja.json' with { type: 'json' };

const row = (feature: string, tag = '体力\n8分主体'): GuideTagItem => ({
  id: 3, title: 'テスト', rowKey: 'example', bpm: '132', category: 'アニメ',
  tag, feature, noteCount: '378'
});

test('mixed editorial tags map both ways, preserve unknown text, and offer bilingual practice tips', () => {
  const tags = '低速&br;复合<br>速度変化、变速，耐力\n多重SC,大音符識別難、CUSTOM';
  const ja = guideTerms(tags, 'ja');
  const zh = guideTerms(tags, 'zh');
  assert.equal(ja.label, '低速、複合、ソフラン、体力、多重スクロール、大音符認識難、CUSTOM');
  assert.equal(zh.label, '低速、复合、变速、体力、多重滚动、大音符读谱难、CUSTOM');
  assert.match(ja.hint, /間隔/);
  assert.match(zh.hint, /节拍/);
  assert.ok(guideTerms('48分', 'zh').hint);
  assert.equal(guideTerms('、\n', 'ja').label, '—');
});

test('current Japanese articles are specific, unique and scoped to individual source revisions', () => {
  const tips = Object.entries(notes);
  assert.ok(tips.length >= 1266);
  assert.equal(new Set(Object.values(notes)).size, tips.length);
  for (const [key, text] of tips) {
    assert.match(key, /^[34]\/(?:[4-9]|10)\/\d+\/[1-9]\d*\/[a-f0-9]{16}$/);
    assert.match(text, /[ぁ-んァ-ヶ]/);
    assert.doesNotMatch(text, /平均密度|[●○]{3}|<br|&br|[这谱击为]/);
  }
  const body = '这是一个以八分音符为主体的中速谱面。除了出现1次的六连打八分音符复合外，主要以二连打和四连打为主。16分音符的数量也很少，而且大多是单发音符，因此适合5星级的玩家尝试一下。';
  const source = row(body + '  \n平均密度：约打/秒  ');
  const key = guideNoteKey(3, 6, source.id, source.noteCount, body);
  assert.equal(key, guideNoteKey(3, 6, source.id, source.noteCount, '\n' + body + ' '));
  const ja = guideCopy(source, 3, 6, 'ja');
  assert.match(ja.feature, /6打の複合/);
  assert.equal(ja.original, body);
  assert.equal(guideCopy(source, 3, 6, 'zh').feature, body);
  assert.equal(guideCopy(row(body + '\n平均密度：约3.21打/秒'), 3, 6, 'ja').feature, ja.feature + '\n平均密度 約3.21打/秒');
  for (const other of [
    guideCopy(row(body + '修订。'), 3, 6, 'ja'),
    guideCopy({ ...source, id: 4 }, 3, 6, 'ja'),
    guideCopy({ ...source, noteCount: '377' }, 3, 6, 'ja'),
    guideCopy(source, 4, 6, 'ja'),
    guideCopy(source, 3, 7, 'ja')
  ]) {
    assert.equal(other.feature, guideTerms('体力', 'ja').hint);
    assert.ok(other.original?.startsWith(body));
  }
});

test('only a final density field is localized and branch labels stay aligned', () => {
  const source = row('这里平均密度很高。\n平均密度：约5.45打每秒（达人谱）（第4位），约5.26打每秒（玄人谱、普通谱）');
  const result = guideCopy(source, 4, 9, 'ja');
  assert.ok(result.feature.endsWith('平均密度 達人 約5.45打/秒、玄人・普通 約5.26打/秒'));
  assert.equal(result.original, source.feature);
  assert.equal(guideCopy(source, 4, 9, 'zh').feature, source.feature);
  assert.equal(guideCopy(row('前半的平均密度比后半高。'), 4, 8, 'ja').original, '前半的平均密度比后半高。');
  assert.match(guideCopy(row('平均密度：约3.82打/秒（达人谱面）\n约3.44打/秒（专业谱面）\n约3.11打/秒（普通谱面）'), 4, 8, 'ja').feature,
    /達人 約3\.82打\/秒、玄人 約3\.44打\/秒、普通 約3\.11打\/秒$/);
  const separate = row('描述中提到平均密度：这里是正文。\n平均密度：约6.34打/秒（达人谱面），平均密度：约5.60打/秒（玄人谱面），平均密度：约5.29打/秒（普通谱面）');
  const translated = guideCopy(separate, 4, 10, 'ja');
  assert.equal(translated.original, separate.feature);
  assert.match(translated.feature, /達人 約6\.34打\/秒、玄人 約5\.60打\/秒、普通 約5\.29打\/秒$/);
  assert.match(guideCopy(row('平均密度: 约4.30打/秒（单人模式）、约4.43打/秒（双人模式）'), 3, 7, 'ja').feature,
    /1人 約4\.30打\/秒、2人 約4\.43打\/秒$/);
});

test('missing measurements do not become placeholder values or fabricated chart reviews', () => {
  for (const lang of ['zh', 'ja']) {
    const summary = guideCopy(row('平均密度：约打/秒', '长复合'), 4, 9, lang);
    assert.equal(summary.feature, guideTerms('长复合', lang).hint);
    assert.ok(summary.feature);
    assert.equal(summary.original, undefined);
    assert.deepEqual(guideCopy(undefined, 4, 9, lang), { tag: '—', feature: '' });
  }
});

test('match only the leading published note count, never a secondary branch or a range', () => {
  for (const [input, expected] of [
    [' ４２ ', 42], ['523・513', 523], ['639(618)', 639], ['564\r\n541', 564],
    ['497(272/272)', 497], ['814・803・785', 814], ['715（526・516）', 715], ['616(599・599)', 616]
  ] as const) assert.equal(mainNoteCount(input), expected, input);
  for (const invalid of ['0', '', '—', '-12', '715-720', '715～720', '715/720', '42x', '3.5', '(420)', 'a\n421']) {
    assert.equal(mainNoteCount(invalid), 0, invalid);
  }
});
