import { createHash } from 'node:crypto';
import type { GuideTagItem } from '../../../types/content.ts';
import notes from './guideNotes.ja.json' with { type: 'json' };
import { guideTerms } from './guideTerms.ts';

const japaneseNotes: Record<string, string> = notes;

// A different source revision, song, difficulty or star must not inherit an old hint.
// The upstream data stores both Oni and Ura under difficulty 4.
export function guideNoteKey(difficulty: number, level: number, id: number, noteCount: string, text: string) {
  const revision = createHash('sha256').update(text.trim()).digest('hex').slice(0, 16);
  return [difficulty, level, id, mainNoteCount(noteCount), revision].join('/');
}

// Parentheses and separators list branch-specific or alternate counts after the main count.
// Do not match arbitrary ranges or use a secondary count to identify a different course.
export function mainNoteCount(input: string) {
  const compact = String(input ?? '').normalize('NFKC').trim().replace(/\r?\n/g, '・');
  const match = compact.match(/^([1-9]\d{0,4})(?:\(\d{1,5}(?:[・/]\d{1,5}){0,2}\)|(?:・\d{1,5}){1,2})?$/u);
  return match ? Number(match[1]) : 0;
}

const branch: Record<string, string> = {
  达人: '達人', 大师: '達人', 玄人: '玄人', 专业: '玄人', 高手: '玄人', 普通: '普通',
  单人: '1人', 双人: '2人'
};

function japaneseDensity(raw: string) {
  const values = Array.from(raw.matchAll(/(\d+(?:\.\d+)?)\s*打(?:每|\/)秒/g), match => match[1]);
  if (!values.length) return '';
  const names = [...raw.matchAll(/达人|大师|玄人|专业|高手|普通|单人|双人/g)].map(m => branch[m[0]]);
  if (values.length === 2 && names.join(',') === '達人,玄人,普通') names.splice(1, 2, '玄人・普通');
  const showLabels = names.length === values.length;
  const parts = values.map((value, i) => (showLabels ? names[i] + ' ' : '') + '約' + value + '打/秒');
  return '平均密度 ' + parts.join('、');
}

export function parseGuideSource(full: string) {
  // The footer starts on a new line and may repeat the label for each branch.
  // A mention of the density in the middle of an article is part of its text.
  const cut = full.search(/^[ \t　]*平均密度\s*[：:]/mu);
  const footer = cut >= 0;
  const text = (footer ? full.slice(0, cut) : full).trim();
  const density = footer ? japaneseDensity(full.slice(cut)) : '';
  // Some upstream rows only contain an unfinished density field.
  return { text, density, clean: density ? full : text };
}

export function guideCopy(row: GuideTagItem | undefined, difficulty: number, level: number, locale: string) {
  if (!row) return { tag: '—', feature: '' };
  const { label, hint } = guideTerms(row.tag || '', locale);
  const { text, density, clean } = parseGuideSource(row.feature || '');
  if (locale !== 'ja') return { tag: label, feature: clean || hint };
  const specific = text ? japaneseNotes[guideNoteKey(difficulty, level, row.id, row.noteCount, text)] : undefined;
  return {
    tag: label,
    feature: [specific || hint, density].filter(Boolean).join('\n'),
    original: text ? clean : undefined
  };
}
