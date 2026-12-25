import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { qaTempPrefix } from './fixtures/qaPaths.mjs';
import { importGrowthModule } from '../scripts/performance/growth-module-loader.mjs';
import { readLedger, deriveProgressForCalendarDays } from '../utils/dailyProgress.ts';

test('durable daily and recent evidence survives restart, new days and repaired history', async () => {
  const userdataDir = await mkdtemp(qaTempPrefix('home-projection-'));
  const source = '990000000000000003';
  const files = {};
  const load = () => importGrowthModule('server/services/home-projection/checkpoint.ts', { userdataDir, publication: { files } });
  const title = () => 'Test';
  const current = [{ song_no: 14, level: 5, high_score: 910000, update_datetime: '2026-01-02T11:00:00Z' }];
  files.current = { sha256: 'current' };
  const fixture = async (index, time = index, score = index) => {
    const ts = new Date(Date.parse('2026-01-01T00:00:00Z') + time * 120000).toISOString();
    const name = 'data_20260101_000000_' + String(index).padStart(4, '0') + '.json';
    const raw = JSON.stringify({ songs: [{ song_no: 11, level: 4, high_score: 800000 + score,
      stage_cnt: index, update_datetime: ts, highscore_datetime: ts }],
      _meta: { full: index % 15 === 0, writer_source: 'wahlap', ts } });
    files['history/' + name] = { sha256: createHash('sha256').update(raw).digest('hex') };
    await writeFile(resolve(userdataDir, source, name), raw);
  };
  try {
    await mkdir(resolve(userdataDir, source));
    for (let i = 0; i < 974; i++) await fixture(i);
    const first = await load();
    const started = performance.now();
    const full = await first.advanceHistory(source, title);
    const checkpoint = await first.encodeCheckpoint(first.reportState(full.state, current, title));
    const fullMs = performance.now() - started;
    assert.equal(full.filesRead, 974);
    // Fresh module and new publication. Do not share the old Maps or promises.
    await fixture(974);
    const next = await load();
    const restart = performance.now();
    const delta = await next.advanceHistory(source, title, checkpoint);
    const saved = await next.encodeCheckpoint(next.reportState(delta.state, current, title));
    const deltaMs = performance.now() - restart;
    console.log({ fullMs, deltaMs, checkpointBytes: saved.length });
    assert.equal(delta.filesRead, 1);
    assert.equal((await next.advanceHistory(source, title, saved)).filesRead, 0);
    const replay = await next.advanceHistory(source, title);
    assert.deepEqual(delta.state, replay.state);
    const evidence = await importGrowthModule('server/services/growth-history/evidence.ts', { userdataDir });
    const { snapshots, fromDay, toDay, truncated } = await evidence.readGrowthScoreEvidence(source);
    const report = await next.restore(saved);
    assert.deepEqual([report.fromDay, report.toDay, report.truncated], [fromDay, toDay, truncated]);
    assert.equal(report.attendance[0].high_score, undefined);
    assert.equal(await next.restore(Buffer.from('invalid')), undefined);
    const manifest = () => importGrowthModule('server/services/growth-history/evidence.ts', { userdataDir, publication: { files } });
    const lease = await manifest();
    assert.equal(lease.matchesPublication(source, 'current', report.cursor, truncated), true);
    assert.equal(lease.matchesPublication(source, 'changed', report.cursor, truncated), false);
    assert.equal(lease.matchesPublication(source, 'current', report.cursor, !truncated), false);
    for (const days of [['2026-01-01'], ['2026-01-02'], ['2026-01-03'], ['2026-01-01','2026-01-02']]) {
      assert.deepEqual(readLedger(report.ledger, report.attendance, days, s => s.song_name, 'current'),
        deriveProgressForCalendarDays(current, snapshots, days, title, 'current'));
    }
    await fixture(10, 10, 0);
    assert.equal((await manifest()).matchesPublication(source, 'current', report.cursor, truncated), false);
    const repair = await load();
    const corrected = await repair.advanceHistory(source, title, saved);
    assert.equal(corrected.filesRead, 975);
    assert.deepEqual(corrected.state, (await repair.advanceHistory(source, title, Buffer.from('invalid'))).state);
    await fixture(975, 12);
    const late = await load();
    const backfill = await late.advanceHistory(source, title, await repair.encodeCheckpoint(repair.reportState(corrected.state, current, title)));
    assert.equal(backfill.filesRead, 976);
    assert.deepEqual(backfill.state, (await late.advanceHistory(source, title)).state);
  } finally { await rm(userdataDir, { recursive: true, force: true }); }
});
