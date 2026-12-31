import type { GuideTagItemsPayload, GuideTagItem, SongCatalogItem } from '../../../types/content';
import { chartCollection } from './regionCharts.ts';
import type { ArcadeRegion } from '../../../utils/arcadeRegion.ts';
import { genreKey } from '../../../utils/rework/catalog.ts';

export const UNRATED = 8;
const japaneseTerms: Record<string, string> = {
  '个人差':'個人差', '节奏难':'リズム難', '复合':'複合', '变速':'速度変化',
  '跳拍':'ハネリズム', '重复配置':'繰り返し配置', '长复合':'長複合', '短复合':'短複合',
  '低速':'低速', '高速':'高速', '连打':'連打', '偶数':'偶数', '综合':'総合', '耐力':'体力',
  '体力':'体力', '物量':'物量', '杀尾':'ラス殺し', '尾杀':'ラス殺し', '节奏':'リズム',
  '大音符':'大音符', '局部难':'局所難', '读谱难':'認識難', '加速':'加速', '减速':'減速'
};
const practice: Record<string, string> = {
  'リズム難': '先に曲を聴いて、拍の頭を意識しながらリズムを確認しましょう。',
  '速度変化': '速度が変わる位置を譜面で確認し、変化の前後を区切って練習しましょう。',
  'ソフラン': '速度変化の直前の音符を目印にしましょう。',
  '長複合': '長い複合は短く区切り、次のまとまりをどちらの手で始めるか確認しましょう。',
  '複合': '面と縁の切り替わりを見て、叩き始める手を決めておきましょう。',
  '体力': '序盤から力を抜き、左右の手を使って後半まで体力を残しましょう。',
  '高速': '密集した部分を低速で確認し、手順を決めてから速度を上げましょう。',
  'ハネリズム': '長短の間隔を声に出し、一定の拍に合わせて練習しましょう。',
  '偶数連打': '偶数打の後に続く音符の入り手を確認しましょう。',
  '24分': '16分と24分の間隔の違いを意識して練習しましょう。',
  '32分': '32分の打数を先に数え、直後の音符までまとめて練習しましょう。'
};

function chartRow(song: SongCatalogItem, course: number, tagId: number, locale: string, original?: GuideTagItem): GuideTagItem {
  const ja = locale === 'ja';
  const number = song.max_combo?.[course - 1];
  const notes = original?.noteCount || (Number(number) > 0 ? String(number) : '');
  const tags = (original?.tag || '').split(/[\n、,，]+/).map(s => s.trim()).filter(Boolean);
  const terms = [...new Set(tags.map(tag => japaneseTerms[tag] ?? tag))];
  const tip = terms.map(tag => practice[tag]).find(Boolean);
  return {
    rowKey: [tagId, song.id, course].join('-'),
    id: Number(song.id), course, genre: genreKey(song.type) ?? undefined,
    title: (ja && song.song_name_jp) || song.song_name,
    bpm: original?.bpm || String(song.bpm || '—'),
    category: String(song.type || '—'), noteCount: notes || '—',
    tag: (ja ? terms : tags).join('、') || '—',
    feature: ja ? tip || '' : original?.feature || '',
    original: ja ? original?.feature : undefined
  };
}

// The editorial source puts both Oni and Ura in difficulty 4. Only attach a
// comment to a unique course with the same published star and note count.
export function regionalGuide(songs: readonly SongCatalogItem[], region: ArcadeRegion, difficulty: number,
  level: number, locale: string, upstream: GuideTagItemsPayload[], unratedLabel: string) {
  const charts = chartCollection(songs, region);
  const courses = difficulty === 4 ? [4, 5] : [difficulty];
  const remaining = new Map<string, { song: SongCatalogItem; course: number }>();
  for (const song of charts.byId.values()) for (const course of courses) {
    if (charts.star(song, course) === level) remaining.set(song.id + '/' + course, { song, course });
  }
  const result = upstream.map(payload => {
    const items: GuideTagItem[] = [];
    for (const row of payload.items) {
      const candidates = courses.map(course => remaining.get(row.id + '/' + course))
        .filter(candidate => candidate && Number(row.noteCount) > 0 &&
          Number(candidate.song.max_combo?.[candidate.course - 1]) === Number(row.noteCount));
      const candidate = candidates.length === 1 ? candidates[0] : null;
      if (!candidate) continue;
      remaining.delete(row.id + '/' + candidate.course);
      items.push(chartRow(candidate.song, candidate.course, payload.tagId, locale, row));
    }
    return { ...payload, items };
  });
  result.push({
    difficulty, level, tagId: UNRATED, tagLabel: unratedLabel,
    items: [...remaining.values()].map(({ song, course }) => chartRow(song, course, UNRATED, locale))
  });
  return result;
}
