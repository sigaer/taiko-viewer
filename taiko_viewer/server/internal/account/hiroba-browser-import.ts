import { createError } from 'h3';
import { parseHirobaBrowserExport, assertHirobaImportTarget, HIROBA_EXPORT_MAX_BYTES } from '../../../utils/hirobaBrowserExport.ts';
import type { LegacyScoreRecord as Score } from '../../domain/score-read-contract.ts';
import { scoreValues } from './score-edit.ts';

const counters = ['stage_cnt', 'clear_cnt', 'full_combo_cnt', 'dondaful_combo_cnt', 'best_score_rank'] as const;
const play = ['good_cnt', 'ok_cnt', 'ng_cnt', 'pound_cnt', 'combo_cnt'] as const;
const crowns = ['played', 'silver', 'gold', 'dondaful'];
const badges = ['', '', 'white', 'bronze', 'silver', 'gold', 'pink', 'purple', 'rainbow'];

export function browserImport(value: unknown, binding: { taiko_id: string; source: string }) {
  try {
    const data = parseHirobaBrowserExport(value);
    if (data) {
      assertHirobaImportTarget(data, binding.taiko_id, binding.source);
      if (Buffer.byteLength(JSON.stringify(data)) > HIROBA_EXPORT_MAX_BYTES) throw Error('文件不能超过 10 MiB');
    }
    return data;
  } catch (error) {
    throw createError({ statusCode: 400, statusMessage: (error as Error).message });
  }
}

export function browserScore(item: Record<string, unknown>): Partial<Score> {
  // Accept only score fields. A file can never set locks, options or ownership.
  const values = scoreValues(Object.fromEntries(['high_score', ...counters, ...play].filter(k => k in item).map(k => [k, item[k]])));
  if (typeof item.high_score !== 'number' || !Number.isSafeInteger(item.high_score) || item.high_score < 0)
    throw createError({ statusCode: 400, statusMessage: 'Hiroba 最高分记录无效，请重新导出' });
  if (values.best_score_rank !== undefined && values.best_score_rank > 8)
    throw createError({ statusCode: 400, statusMessage: 'Hiroba 成绩评级无效' });
  if (item._hiroba_crown !== undefined) {
    if (!crowns.includes(String(item._hiroba_crown))) throw createError({ statusCode: 400, statusMessage: 'Hiroba 王冠记录无效' });
    values._hiroba_crown = String(item._hiroba_crown);
  }
  const crown = crowns.indexOf(String(values._hiroba_crown));
  values.stage_cnt = Math.max(values.stage_cnt || 0, 1);
  for (const [index, key] of (['clear_cnt', 'full_combo_cnt', 'dondaful_combo_cnt'] as const).entries())
    if (crown >= index + 1) values[key] = Math.max(values[key] || 0, 1);
  if (values.best_score_rank) values._hiroba_badge = badges[values.best_score_rank];
  return values;
}

/** Scores and judgments travel together. Cumulative achievements never regress. */
export function mergeBrowserScore(current: Partial<Score>, incoming: Partial<Score>, captured: string) {
  const result = { ...current };
  const better = Number(incoming.high_score ?? -1) > Number(current.high_score ?? -1);
  if (better) {
    for (const key of [...play, 'option_flg', 'tone_flg', 'highscore_mode', 'highscore_datetime'] as const) delete result[key];
    result.high_score = incoming.high_score;
    for (const key of play) if (incoming[key] !== undefined) result[key] = incoming[key];
    result.highscore_datetime = captured;
  } else if (incoming.high_score === current.high_score && play.every(key => current[key] === undefined)) {
    for (const key of play) if (incoming[key] !== undefined) result[key] = incoming[key];
  }
  for (const key of counters)
    if (current[key] !== undefined || incoming[key] !== undefined) result[key] = Math.max(Number(current[key] || 0), Number(incoming[key] || 0));
  const oldCrown = crowns.indexOf(String(current._hiroba_crown));
  const newCrown = crowns.indexOf(String(incoming._hiroba_crown));
  if (newCrown > oldCrown) result._hiroba_crown = crowns[newCrown];
  if (result.best_score_rank) result._hiroba_badge = badges[result.best_score_rank];
  return result;
}
