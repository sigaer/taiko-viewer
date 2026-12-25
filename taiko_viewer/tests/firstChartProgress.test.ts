import test from 'node:test';
import assert from 'node:assert/strict';
import { deserialize, serialize } from 'node:v8';
import { deriveProgressForRange, emptyLedger, extendLedger, readLedger, type GrowthSnapshot } from '../utils/dailyProgress.ts';
import { projectScoreFacts } from '../utils/growthHistory.ts';
import { buildWeeklyGrowthRecap } from '../server/services/growth-weekly/composer.ts';

const day = '2026-12-23';
const play = day + ' 20:01:00';
const fc = {
  song_no: 101, level: 4, high_score: 980000, stage_cnt: 2, clear_cnt: 2, full_combo_cnt: 1,
  dondaful_combo_cnt: 0, good_cnt: 95, ok_cnt: 5, ng_cnt: 0, combo_cnt: 100, best_score_rank: 7,
  highscore_datetime: play, update_datetime: play
};
const full: GrowthSnapshot = { full: true, source: 'wahlap', timestamp: '2026-12-20 18:00:00', songs: [] };
const sync: GrowthSnapshot = { ...full, full: false, timestamp: day + ' 14:20:00' };
const latest: GrowthSnapshot = { ...sync, timestamp: day + ' 20:45:00', songs: [fc] };
const title = () => 'Test';
const daily = (history: GrowthSnapshot[]) => deriveProgressForRange([], history, day, day, title)[0]!;
const types = (history: GrowthSnapshot[]) => daily(history).events.flatMap(e => e.facts.map(f => f.type));

test('one sync containing three first crowns yields three new FCs, even after restoring an empty delta', () => {
  const batch = { ...latest, songs: [
    { ...fc, song_no: 100, stage_cnt: 1, clear_cnt: 1 },
    { ...fc, full_combo_cnt: 2 },
    { ...fc, song_no: 102 }
  ] };
  const history = [full, sync, batch];
  const ledger = emptyLedger();
  assert.ok(extendLedger(ledger, history.slice(0, 2), title));
  const bytes = serialize(ledger);
  const restored = deserialize(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  assert.ok(extendLedger(restored, [batch], title));
  const days = readLedger(restored, [], [day], title);
  assert.deepEqual(days, [daily(history)]);
  const facts = projectScoreFacts(1, 1, days);
  const report = buildWeeklyGrowthRecap({
    profileId: '1', facts, measurements: [],
    range: { from: day, to: day, timezone: 'Asia/Shanghai', maxDays: 31 },
    coverage: { scoreHistoryState: 'complete', scoreHistoryFrom: day, scoreHistoryTo: day,
      measurementState: 'unknown', measurementFrom: null, measurementTo: null }
  }, { from: day, to: day, isCompleteWeek: false }, null);
  assert.deepEqual(report.totals, { distinctCharts: 3, fc: 3, df: 0, pb: 0, rankUpgrade: 3, completedGoals: 0 });
  assert.equal(types([...history, batch]).filter(t => t === 'fc').length, 3);
});

test('another attempt can earn the first crown without beating the best score', () => {
  const row = { ...fc, highscore_datetime: day + ' 18:10:00', ng_cnt: 2, combo_cnt: 65 };
  const batch = { ...latest, songs: [row] };
  for (const previous of [[], [{...fc, stage_cnt: 0, high_score: 0, clear_cnt: 0, full_combo_cnt: 0}]]) {
    assert.deepEqual(types([{ ...sync, full: true, songs: previous }, batch]), ['fc', 'rank-upgrade']);
  }
  assert.ok(!types([full, batch]).includes('fc'), 'cross-midnight counters alone cannot date an FC');
  assert.ok(!types([sync, batch]).includes('fc'), 'a lone delta does not establish absence');
  const known = { ...row, stage_cnt: 1, full_combo_cnt: 0, clear_cnt: 1, update_datetime: full.timestamp, highscore_datetime: full.timestamp };
  assert.deepEqual(types([{ ...full, songs: [known] }, sync,
    { ...batch, songs: [{ ...known, stage_cnt: 3, full_combo_cnt: 1, update_datetime: play }] }]), ['fc']);
});

test('new clears and DF use the same window and never invent a PB', () => {
  const rows = [{ ...fc, full_combo_cnt: 0 }, { ...fc, song_no: 103, dondaful_combo_cnt: 1, good_cnt: 100, ok_cnt: 0 }];
  assert.deepEqual(types([full, sync, { ...latest, songs: rows }]), ['df', 'rank-upgrade', 'clear-upgrade', 'rank-upgrade']);
});

test('uncertain first observations do not grant a new FC', () => {
  for (const extra of [{ excludedReason: 'import' }, { excludedReason: 'manual' }, { source: 'hiroba' },
    { chartExclusions: { '101:4': 'discontinuity-baseline' } }, { songs: [{ ...fc, update_datetime: day + ' 23:00:00' }] },
    { songs: [{ ...fc, highscore_datetime: day + ' 10:00:00' }] }]) {
    assert.ok(!types([full, sync, { ...latest, ...extra }]).includes('fc'));
  }
  assert.ok(!types([full, { ...sync, excludedReason: 'repair' }, latest]).includes('fc'));
  assert.ok(!types([{ ...full, songs: [fc] }, { ...sync, full: true }, latest]).includes('fc'));
  assert.ok(!types([latest]).includes('fc'));
});

test('a uniquely dated FC across midnight is credited on the score day only', () => {
  const batch = { ...latest, timestamp: '2026-12-24 14:00:00', songs: [{ ...fc, update_datetime: '2026-12-24 11:00:00' }] };
  const days = deriveProgressForRange([], [full, sync, batch], day, '2026-12-24', title);
  assert.deepEqual(days.map(d => d.events.flatMap(e => e.facts.map(f => f.type))), [['fc','rank-upgrade'], ['played']]);
});
