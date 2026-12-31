import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { danCourse, readNeighbours, type GradePage } from '../utils/rework/dan.ts';
import { danExtraSections, localizedDanPage } from '../utils/rework/danLocale.ts';
import { legacyGradePage } from '../utils/gradeDojoLegacy.ts';

const routes = (page: GradePage) => Object.values(readNeighbours(page.navigationHtml)).map(n => n?.to);
const courses = (year: number): GradePage[] => JSON.parse(readFileSync(new URL(
  '../assets/data/grade_dojo_nijiiro_' + year + '.json', import.meta.url
), 'utf8')).grades;
const markup = (page: GradePage) => JSON.stringify(page).match(/<[^>]+>/g);
const tabs = (page: GradePage) => page.sections.flatMap(s => s.tabs ?? []).length;
const trackList = (page: GradePage) => danCourse(page).songs?.songs.map(
  ({matchTitle, difficulty, star, combo, bpm, href}) => [matchTitle, difficulty, star, combo, bpm.replace(/[約约 ]/g, ''), href]
);
const normalize = (value: string) => value.replace('魂ゲージ', '魂槽').replace('たたけた数', '击打数')
  .replace('連打数', '连打数').replace(/(\d+(?:打|%)?)(未満|以上)/u, (_, count, operator) => (operator === '以上' ? '≥' : '＜') + count)
  .replace(/\s+/g, '');
const targets = (page: GradePage) => danCourse(page).conditions!.tiers.map(tier =>
  [tier.kind, tier.values.map(group => group.map(normalize))]);

for (const year of [2025, 2026]) {
  test('all ' + year + ' Dan translations retain every song, threshold, route, tab and fragment', () => {
    const data = courses(year);
    assert.equal(data.length, 19);
    for (const page of data) {
      const original = JSON.stringify(page);
      const zh = localizedDanPage(page, 'zh'), ja = localizedDanPage(page, 'ja');
      assert.equal(JSON.stringify(page), original);
      assert.equal(ja.slug, zh.slug);
      assert.deepEqual(routes(ja), routes(zh));
      assert.deepEqual(markup(ja), markup(zh));
      assert.deepEqual(trackList(ja), trackList(zh), page.slug);
      assert.deepEqual(targets(ja), targets(zh), page.slug);
      assert.match(zh.title, /段位道场/);
      assert.match(ja.title, /ニジイロ/);
      for (const localized of [ja, zh]) {
        const sections = danExtraSections(localized);
        assert.equal(sections.flatMap(s => s.tabs ?? []).length, tabs(page));
        assert.ok(sections.every(s => !!s.blocks.length || !!s.tabs?.length));
        assert.equal(sections.length, new Set(sections.map(s => s.title)).size);
      }
    }
  });
}

test('first-section tips, strict thresholds and legacy labels are visible in both languages', () => {
  const [fifth] = courses(2026);
  const [ja,zh] = ['ja','zh'].map(lang => localizedDanPage(fifth, lang));
  assert.equal(danExtraSections(ja)[0].tabs?.[0].title, '1曲目');
  assert.equal(danExtraSections(zh)[0].tabs?.[0].title, '第1曲');
  assert.equal(danCourse(localizedDanPage(courses(2026)[13], 'zh')).conditions?.tiers[0].values[1][0], '可 ＜ 120');
  for (const year of ['2023', '2024'] as const) {
    const cn = localizedDanPage(legacyGradePage(year, 'zh'), 'zh');
    assert.deepEqual(targets(cn), targets(legacyGradePage(year, 'ja')));
    assert.equal(danExtraSections(cn).at(-1)?.title, '其他');
    assert.equal(danCourse(cn).songs?.songs[0].order, '第1曲');
  }
});
