import { createHash } from 'node:crypto';
import { AXES, type Ability } from '../../../types/recommendation-feedback.ts';
import type { V2ConstantsItem } from '../../../types/content';
import { calculateV2 } from '../../../utils/rtCalculator.ts';
import type { LegacyScoreRecord } from '../../domain/score-read-contract.ts';

export const chartKey = (row: LegacyScoreRecord) => 'song:' + row.song_no + ':course:' + row.level;
export function exactRecords(songs: LegacyScoreRecord[]) {
  const records = new Map<string, LegacyScoreRecord | null>();
  for (const row of songs) {
    if (!row || !/^[1-9]\d*$/.test(String(row.song_no)) || !/^[1-5]$/.test(String(row.level))) continue;
    const key = chartKey(row);
    records.set(key, records.has(key) ? null : row);
  }
  return records;
}

export const count = (value: unknown) =>
  (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) &&
  Number.isSafeInteger(Number(value)) &&
  Number(value) >= 0
    ? Number(value)
    : null;

// Viewer observation profile: mean of the top 20 eligible charts on each axis.
export function measureAbility(
  charts: V2ConstantsItem[],
  records: ReturnType<typeof exactRecords>
): Ability | null {
  const tops = AXES.map(() => [] as number[]);
  const hash = createHash('sha256').update('viewer-v2-center-top20-mean-v1');
  let samples = 0;
  for (const chart of [...charts].sort((a, b) => a.id - b.id || a.difficulty.localeCompare(b.difficulty))) {
    const course = { hard: 3, oni: 4, edit: 5 }[chart.difficulty];
    hash.update(
      JSON.stringify([
        chart.id,
        course,
        chart.totalNotes,
        chart.subConstant1,
        chart.mainConstant,
        chart.subConstant2,
        chart.stamina,
        chart.handspeed,
        chart.burst,
        chart.rhythm,
        chart.complex
      ])
    );
    const row = records.get('song:' + chart.id + ':course:' + course);
    if (!row) continue;
    const good = count(row.good_cnt),
      ok = count(row.ok_cnt),
      bad = count(row.ng_cnt);
    if (good === null || ok === null || bad === null || good + ok + bad !== chart.totalNotes) continue;
    const stat = calculateV2(chart, { good, ok, bad });
    if (!stat.eligible || !stat.dimensions.every(Number.isFinite)) continue;
    stat.dimensions.forEach((value, i) => {
      const top = tops[i]!;
      top.push(value);
      top.sort((a, b) => b - a);
      if (top.length > 20) top.pop();
    });
    samples++;
  }
  if (samples < 20) return null;
  return {
    revision: hash.digest('hex'),
    samples,
    values: Object.fromEntries(
      AXES.map((axis, i) => [axis, tops[i]!.reduce((a, b) => a + b, 0) / 20])
    ) as Ability['values']
  };
}
