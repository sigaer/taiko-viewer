const origin = 'https://donderhiroba.jp';
const difficulties = [['oni_ura', 5], ['oni', 4], ['hard', 3], ['normal', 2], ['easy', 1]];

export function documentFor(html) {
  if (!html || /指定されたページは存在しません|非公開のため|閲覧できません/.test(html)
      || (/<html\b/i.test(html) && !/<\/html\s*>/i.test(html))) throw Error('成绩页面不完整，请重新读取');
  return new DOMParser().parseFromString(html, 'text/html');
}

export function profile(html) {
  const dom = documentFor(html), area = dom.querySelector('#mydon_area');
  const match = area?.textContent.match(/太鼓番\s*[：:]\s*([0-9]{10,14})/)
    || area?.querySelector('.detail')?.textContent.match(/\b([0-9]{10,14})\b/);
  if (!match) throw Error('请先在 Hiroba 登录并选择自己的卡片');
  const names = area.querySelectorAll(':scope > div');
  return { taikoNo: match[1], title: names[0]?.textContent.trim() || '',
    hasPlate: !!area.querySelector('img[src*="imgsrc_titleplate.php"]'),
    hasDan: !!area.querySelector('img[src*="imgsrc_danlabel.php"]'),
    nickname: names[1]?.querySelector('div')?.textContent.trim() || '' };
}

function crownToken(src) {
  const filename = new URL(String(src || ''), origin).pathname.split('/').pop().toLowerCase();
  const token = filename.match(/^crown_(?:large_|button_)?(.+)\.(?:png|webp|gif|svg)$/)?.[1];
  return token?.replace(/_\d{3,4}$/, '').replace(/^played_/, '');
}

export function crown(src) {
  const token = crownToken(src);
  return ({ 0: 'played', 1: 'silver', 2: 'gold', 3: 'dondaful', played: 'played', silver: 'silver',
    gold: 'gold', dondaful: 'dondaful', donderfull: 'dondaful' })[token] || null;
}

export function list(html, genre, levels, taikoNo) {
  const dom = documentFor(html), tasks = new Map();
  if (dom.querySelector('#mydon_area') && profile(html).taikoNo !== taikoNo) throw Error('Hiroba 卡片已切换，请重新导出');
  let catalogued = 0;
  for (const box of dom.querySelectorAll('.contentBox')) {
    const title = box.querySelector('.songName, .songNameArea span');
    const buttons = box.querySelector('.buttonList');
    if (!title && !buttons) continue;
    if (!title || !buttons) throw Error('歌曲列表不完整，请重新读取');
    let count = 0;
    for (const image of buttons.querySelectorAll('img')) {
      const src = image.getAttribute('src') || '';
      if (!src.includes('crown_') && !image.classList.contains('crown')) continue;
      if (crownToken(src) === 'none') { count++; continue; }
      const state = crown(src), link = image.closest('a');
      // An unfamiliar list icon is not evidence of an unplayed chart. Fetch its
      // linked detail and require a valid score/crown there instead of dropping it.
      if (!link) {
        const imageLevel = difficulties.find(([name]) => [...image.classList].some(c => c.includes(name)))?.[1];
        if (imageLevel && !levels.includes(imageLevel)) { count++; continue; }
        const filename = new URL(src, origin).pathname.split('/').pop().slice(0, 100);
        throw Error(`歌曲分类 ${genre} 的王冠缺少谱面链接（${filename}），请更新脚本；若仍报错请提供此文件名`);
      }
      const url = new URL(link.getAttribute('href'), origin);
      const song = url.searchParams.get('song_no');
      const explicit = url.searchParams.get('level');
      const level = explicit ? Number(explicit) : difficulties.find(([name]) => [...image.classList].some(c => c.includes(name)))?.[1];
      if (url.origin !== origin || url.pathname !== '/score_detail.php' || !/^[0-9]+$/.test(song || '') || !Number.isSafeInteger(Number(song))
          || Number(song) <= 0 || ![1, 2, 3, 4, 5].includes(level)
          || (url.searchParams.has('genre') && url.searchParams.get('genre') !== String(genre)))
        throw Error('歌曲列表的谱面标识无效');
      count++;
      if (levels.includes(level)) tasks.set(`${song}:${level}`, { song: Number(song), level, crown: state });
    }
    if (!count) throw Error('歌曲列表缺少王冠信息');
    catalogued += count;
  }
  if (!catalogued) throw Error('歌曲列表为空或登录已失效，请重新登录后导出');
  return [...tasks.values()];
}

function number(text) {
  const value = String(text).trim().match(/^(?:[^0-9-]*)([0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:[^0-9]*)$/);
  if (!value) throw Error('成绩数字格式无法识别');
  const parsed = Number(value[1].replaceAll(',', ''));
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw Error('成绩数字无效');
  return parsed;
}

export function detail(html, task, taikoNo) {
  const dom = documentFor(html);
  if (dom.querySelector('#mydon_area') && profile(html).taikoNo !== taikoNo) throw Error('Hiroba 卡片已切换，请重新导出');
  for (const table of dom.querySelectorAll('.scoreDetailTable'))
    if (table.querySelector('.section_crown') && table.querySelector('.section_lavel')) table.remove();
  const status = dom.querySelector('.scoreDetailStatus .crown[src]');
  const scores = dom.querySelectorAll('.high_score');
  const state = crown(status?.getAttribute('src'));
  if (!state || scores.length !== 1) throw Error(`谱面 ${task.song}/${task.level} 详情不完整`);
  const row = { song_no: task.song, level: task.level, high_score: number(scores[0].textContent), _hiroba_crown: state };
  const rank = dom.querySelector('.scoreDetailStatus .best_score_icon')?.getAttribute('src')?.match(/best_score_rank_([2-8])_640/)?.[1];
  if (rank) row.best_score_rank = Number(rank);
  for (const [key, selector] of Object.entries({ good_cnt: '.good_cnt', ok_cnt: '.ok_cnt', ng_cnt: '.ng_cnt',
    pound_cnt: '.pound_cnt', combo_cnt: '.combo_cnt', stage_cnt: '.stage_cnt', clear_cnt: '.clear_cnt',
    full_combo_cnt: '.full_combo_cnt', dondaful_combo_cnt: '.dondaful_combo_cnt, .dondafull_combo_cnt' })) {
    const node = dom.querySelector(selector);
    if (node) row[key] = number(node.textContent);
  }
  return row;
}

export function exportFile(user, levels, songs, exportedAt = new Date().toISOString()) {
  return { format: 'sakura-hiroba-scores', version: 1, taikoNo: user.taikoNo, nickname: user.nickname, title: user.title, art: user.art,
    exportedAt, complete: true, scope: { genres: [1, 2, 3, 4, 5, 6, 7, 8], levels }, expectedCharts: songs.length, songs };
}
