import chinese from '../../locales/dan.zh.json' with { type: 'json' };
import { danGradeName, type GradePage, type GradeSection } from './dan.ts';

const glossary: Readonly<Record<string, string>> = chinese;
const difficulties: Record<string, string> = { かんたん: '简单', ふつう: '普通', むずかしい: '困难', おに: '魔王' };
const metrics: Record<string, string> = { 魂ゲージ: '魂槽', たたけた数: '击打数', 連打数: '连打数', 良: '良', 可: '可', 不可: '不可' };
const comparisons: Record<string, string> = { 以上: '≥', 以下: '≤', 未満: '＜' };

/** Use the captured numbers and operators directly. 未満 excludes the threshold itself. */
function chineseText(text: string) {
  const target = text.match(/^(魂ゲージ|たたけた数|連打数|不可|可|良)([\d?]+)(%|打)?(以上|以下|未満)?$/u);
  if (target) {
    const [, name, value, suffix = '', operator] = target;
    return [metrics[name], comparisons[operator], value + suffix].filter(Boolean).join(' ');
  }
  if (/^[良可不数以下第＆＋()= +％%０-９0-9未満以上]+$/u.test(text) && /未満|以上|以下/u.test(text))
    return text.replace(/([\d()＋+]+)(未満|以上|以下)/gu, (_, value, operator) => ' ' + comparisons[operator] + ' ' + value)
      .replaceAll('＆', '，且');
  if (/^ニジイロ(?:段位道場)?\d{4}(?: [一二三四五六七八九十初超名達玄級段人]+)?$/u.test(text))
    return danGradeName(text.replace('ニジイロ段位道場', '虹段位道场 ').replace('ニジイロ', '虹 '), 'zh');
  if (/^(?:[一二三四五]級|達人)(?: [A-Z ]+)?$/u.test(text)) return danGradeName(text, 'zh');
  if (/^[123]曲目$/u.test(text)) return '第' + text[0] + '曲';
  if (/^約[\d.％%秒打/？?～—〜 -]+$/u.test(text)) return text.replace('約', '约 ').replace('％', '%');
  if (/^\d+打$/u.test(text)) return text.replace('打', ' 打');
  if (/^\d+[・\d]*小節[:：]/u.test(text)) return text.replaceAll('小節', ' 小节').replaceAll('拍子', ' 拍');
  const difficulty = text.match(/^(おに|むずかしい|ふつう|かんたん)(★×\d+)$/u);
  if (difficulty) return difficulties[difficulty[1]] + difficulty[2];
  return Object.hasOwn(glossary, text) ? glossary[text] : text;
}

// Only local, tracked wiki fragments enter here. Translate complete text nodes,
// never attributes, routes, styles or markup. Unrecognised names stay intact.
function chineseFragment(html: string) {
  return html.replace(/<[^>]+>|[^<]+/gu, node => {
    if (node.startsWith('<')) return node;
    const text = node.trim();
    if (!text) return node;
    const result = chineseText(text);
    if (result === text) return node;
    return node.replace(text, () => result.replaceAll('<', '&lt;').replaceAll('>', '&gt;'));
  });
}

export function localizedDanPage(page: GradePage, locale: string): GradePage {
  const ja = locale === 'ja';
  const modified = page.lastModified.replace(/^Last-modified:\s*/u, '');
  const lastModified = modified === '-' ? '' : (ja ? '最終更新 ' : '最近更新 ') +
    (ja ? modified : modified.replace(/\([月火水木金土日]\)/u, '').replace(/\s+/gu, ' '));
  if (ja) return { ...page, lastModified };
  return {
    ...page, title: chineseText(page.title), displayTitle: chineseText(page.displayTitle), lastModified,
    navigationHtml: chineseFragment(page.navigationHtml),
    sections: page.sections.map(section => ({
      title: chineseText(section.title),
      blocks: section.blocks.map(block => ({ ...block, html: chineseFragment(block.html) })),
      tabs: section.tabs?.map(tab => ({ title: chineseText(tab.title), html: chineseFragment(tab.html) }))
    }))
  };
}

/** Some 2026 pages place song tips directly under 詳細 instead of a separate 攻略 section. */
export function danExtraSections(page: GradePage): GradeSection[] {
  const [first, ...sections] = page.sections;
  if (first?.tabs?.length) sections.unshift({ title: '攻略', tabs: first.tabs, blocks: [] });
  return sections.filter(section => section.blocks.length || section.tabs?.length);
}
