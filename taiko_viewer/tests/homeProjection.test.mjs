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
    const checkpoint = await first.encodeCheckpoint(full.state);
    const fullMs = performance.now() - started;
    assert.equal(full.filesRead, 974);
    // Fresh module and new publication. Do not share the old Maps or promises.
    await fixture(974);
    const next = await load();
    const restart = performance.now();
    const delta = await next.advanceHistory(source, title, checkpoint);
    const saved = await next.encodeCheckpoint(delta.state);
    const deltaMs = performance.now() - restart;
    console.log({ fullMs, deltaMs, checkpointBytes: saved.length });
    assert.equal(delta.filesRead, 1);
    assert.equal((await next.advanceHistory(source, title, saved)).filesRead, 0);
    const replay = await next.advanceHistory(source, title);
    assert.deepEqual(delta.state, replay.state);
    const evidence = await importGrowthModule('server/services/growth-history/evidence.ts', { userdataDir });
    const { snapshots } = await evidence.readGrowthScoreEvidence(source);
    for (const days of [['2026-01-01'], ['2026-01-02'], ['2026-01-03'], ['2026-01-01','2026-01-02']]) {
      assert.deepEqual(readLedger(delta.state.ledger, [], days, title), deriveProgressForCalendarDays([], snapshots, days, title));
    }
    await fixture(10, 10, 0);
    const repair = await load();
    const corrected = await repair.advanceHistory(source, title, saved);
    assert.equal(corrected.filesRead, 975);
    assert.deepEqual(corrected.state, (await repair.advanceHistory(source, title, Buffer.from('invalid'))).state);
    await fixture(975, 12);
    const late = await load();
    const backfill = await late.advanceHistory(source, title, await repair.encodeCheckpoint(corrected.state));
    assert.equal(backfill.filesRead, 976);
    assert.deepEqual(backfill.state, (await late.advanceHistory(source, title)).state);
  } finally { await rm(userdataDir, { recursive: true, force: true }); }
});
