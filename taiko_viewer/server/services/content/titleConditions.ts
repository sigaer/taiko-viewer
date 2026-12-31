import zh from './titleConditions.zh.json' with { type: 'json' };
import ja from './titleConditions.ja.json' with { type: 'json' };
import type { SongCatalogItem, TitleCatalogItem, TitlesPagePayload } from '../../../types/content.ts';

type TitlesSong = Pick<SongCatalogItem, 'id' | 'song_name' | 'song_name_jp'>;
type WikiCell = { tag?: string; html?: string };
type WikiRow = { cells?: WikiCell[] };
export type TitleReference = { rows?: WikiRow[] };

// Display plain text only. In particular, never expose HTML or navigate to
// links embedded in the reference table. Extract song names from chart links.
const escapes: Record<string, string> = { '&amp;': '&', '&quot;': '"', '&#x27;': "'", '&#39;': "'", '&lt;': '<', '&gt;': '>', '&nbsp;': ' ' };
const spaces = (value: string) => value.replace(/\s+/gu, ' ').trim();
const text = (html: string) => spaces(html.replace(/<br\b[^>]*>/gi, ' ').replace(/<[^>]*>/g, '')
  .replace(/&(?:amp|quot|#x27|#39|lt|gt|nbsp);/gi, s => escapes[s.toLowerCase()]));
const normalized = (name: string) => spaces(name.normalize('NFKC')).toLowerCase();
const simpleName = (name: string) => normalized(name).replace(/\s*\((?:裏|裏譜面)\)$/u, '');
const format = (s: string, args: string[]) => s.replace(/\{(\d+)\}/g, (_, i) => args[Number(i)] ?? '');
const lookup = (messages: Record<string, string>, key: string) => Object.hasOwn(messages, key) ? messages[key] : undefined;
const parameters = (values: string[]) => (value: string) => '{' + (values.push(value) - 1) + '}';

function songIndex(songs: readonly TitlesSong[]) {
  const index = new Map<string, TitlesSong | null>();
  for (const song of songs) {
    if (!Number.isSafeInteger(Number(song.id)) || Number(song.id) <= 0) continue;
    for (const name of [song.song_name, song.song_name_jp]) {
      if (!name) continue;
      const key = normalized(name);
      const collision = index.has(key) && index.get(key)?.id !== song.id;
      index.set(key, collision ? null : song);
    }
  }
  return index;
}

function chartLink(html: string) {
  const href = html.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
  if (!href) return false;
  try {
    const url = new URL(href);
    return url.hostname === 'wikiwiki.jp' && /^\/taiko-fumen\/収録曲\/(?:おに|むずかしい|ふつう|かんたん)\//u.test(decodeURIComponent(url.pathname));
  } catch { return false; }
}

export function referenceTitles(document: TitleReference, songs: readonly TitlesSong[], locale: string): TitlesPagePayload {
  const index = songIndex(songs);
  const titles: TitleCatalogItem[] = [];
  for (const [row, entry] of (document?.rows ?? []).entries()) {
    const cells = entry?.cells;
    if (!Array.isArray(cells) || cells[1]?.tag !== 'td' || typeof cells[1].html !== 'string' ||
      cells[2]?.tag !== 'td' || typeof cells[2].html !== 'string') continue;
    const name = text(cells[1].html);
    if (!name) continue;
    const ids = new Set<number>(), args: string[] = [];
    const param = parameters(args);
    let incomplete = false;
    const template = text(cells[2].html.replace(/<a\b[^>]*>[\s\S]*?<\/a>|[0-9]+/gi, part => {
      const value = text(part);
      if (chartLink(part)) {
        const song = index.get(simpleName(value));
        if (song) ids.add(Number(song.id));
        else incomplete = true;
      }
      return param(value);
    }));
    const original = text(cells[2].html);
    const translation = locale === 'zh' ? lookup(zh, template) : undefined;
    const condition = translation ? format(translation, args.map(value => value === 'AIバトル演奏' ? 'AI 对战演奏'
      : value === 'このQRコード' ? '活动二维码' : value)) : original;
    // Row numbers are display keys, never official title or plate IDs.
    titles.push({ id: -row - 1, name, rarity: 0, condition, songIds: incomplete ? [] : [...ids],
      ...(translation ? { originalCondition: original } : {}) });
  }
  return { titles, total: titles.length };
}

export function japaneseConditions(data: TitlesPagePayload, songs: readonly TitlesSong[]): TitlesPagePayload {
  const index = songIndex(songs);
  const titles = data.titles.map(title => {
    const values: string[] = [];
    const key = title.condition.replace(/《[^》]+》|[0-9０-９]+/gu, parameters(values));
    const template = lookup(ja, key);
    if (!template) return title;
    const condition = format(template, values.map(value => {
      if (!value.startsWith('《')) return value.normalize('NFKC');
      const name = value.slice(1, -1);
      const song = index.get(normalized(name));
      return '《' + (song?.song_name_jp || name) + '》';
    }));
    return { ...title, condition, originalCondition: title.condition };
  });
  return { ...data, titles };
}
