import { createError } from "h3";
import { scoreTimeIssue } from "./kinoko-time.ts";
import type { LegacyScoreRecord as Score } from "../../domain/score-read-contract.ts";

const counts = ["stage_cnt", "clear_cnt", "full_combo_cnt", "dondaful_combo_cnt", "best_score_rank"] as const;
const play = ["good_cnt", "ok_cnt", "ng_cnt", "pound_cnt", "combo_cnt"] as const;
const flags = ["option_flg", "tone_flg"] as const;

export function scoreIdentity(song: unknown, course: unknown) {
  const songNo = Number(song);
  const level = Number(course);
  if (!Number.isSafeInteger(songNo) || songNo <= 0 || !Number.isInteger(level) || level < 1 || level > 5) {
    throw createError({ statusCode: 400, statusMessage: "谱面标识无效" });
  }
  return { songNo, level };
}

export function scoreValues(values: Record<string, unknown> = {}, imported = false) {
  const output: Partial<Score> = {};
  for (const key of ["high_score", ...counts, ...play, "highscore_mode"] as const) {
    if (!imported && key === "highscore_mode") continue;
    const raw = values?.[key];
    if (raw === undefined || raw === null || raw === "") continue;
    const value = Number(raw);
    if (!["string", "number"].includes(typeof raw) || !Number.isSafeInteger(value) || value < 0) {
      throw createError({ statusCode: 400, statusMessage: key + " 必须是非负整数" });
    }
    output[key] = value;
  }
  if (imported) {
    for (const key of flags) {
      const data = values[key];
      if (data == null) continue;
      if (!Array.isArray(data) || data.length > 8 || data.some(v =>
        !(Number.isSafeInteger(v) || (typeof v === "string" && v.length <= 32)))) {
        throw createError({ statusCode: 400, statusMessage: key + " 选项格式无效" });
      }
      output[key] = [...data];
    }
    if (typeof values.highscore_datetime === "string" && values.highscore_datetime.trim()) {
      const highscore_datetime = values.highscore_datetime.trim();
      if (!scoreTimeIssue({ highscore_datetime }, new Date())) output.highscore_datetime = highscore_datetime;
    }
  }
  return output;
}

/** Multiple entries for one chart carry one winning play and cumulative counters. */
export function combineImport(a: Partial<Score>, b: Partial<Score>) {
  const result = { ...(Number(a.high_score ?? -1) > Number(b.high_score ?? -1) ? a : b) };
  for (const key of counts) {
    if (a[key] !== undefined || b[key] !== undefined) result[key] = Math.max(a[key] || 0, b[key] || 0);
  }
  return result;
}

/** Keep omissions intact on a partial edit. A replacement play must keep its own options and judgements. */
export function editScore(target: Score, values: Partial<Score>, stamp: string,
  { created = false, imported = false, override = false, notes = 0 } = {}) {
  const newBest = values.high_score !== undefined && values.high_score !== Number(target.high_score);
  const replacement = imported && (newBest || (values.high_score !== undefined &&
    values.highscore_datetime !== undefined && values.highscore_datetime !== target.highscore_datetime));
  const next = { ...target };
  if (replacement) {
    for (const key of [...play, ...flags, "highscore_mode"] as const) delete next[key];
  }
  Object.assign(next, values);
  const total = Number(next.good_cnt || 0) + Number(next.ok_cnt || 0) + Number(next.ng_cnt || 0);
  if (total > 0 && Number(next.combo_cnt || 0) > total) {
    throw createError({ statusCode: 400, statusMessage: "最大连击不能超过良、可、不可的总物量" });
  }
  const weighted = Number(next.good_cnt || 0) + Number(next.ok_cnt || 0) * 0.5;
  if (notes > 0 && weighted > notes) {
    throw createError({ statusCode: 400, statusMessage: "良率不能超过100%（谱面物量 " + notes + "）" });
  }
  if (!created && !replacement && Object.keys(values).every(key =>
    JSON.stringify(target[key]) === JSON.stringify(values[key]))) return false;
  if (replacement) {
    for (const key of [...play, ...flags, "highscore_mode"] as const) delete target[key];
  }
  Object.assign(target, next);
  if (override) target._manual_override = true;
  target.update_datetime = stamp;
  if ((newBest || created) && !values.highscore_datetime) target.highscore_datetime = stamp;
  return true;
}
