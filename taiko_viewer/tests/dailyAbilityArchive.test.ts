import test from 'node:test';
import { createFileScoreReader } from './fixtures/file-score-reader.ts';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { readDailyAbilityArchive, mergeDailyAbilityMeasurements, mergeWeeklyAbilityMeasurements } from '../server/services/growth-history/daily-archive.ts';

test('archive restores historical dates without replacing existing frozen Viewer values', async () => {
  const root = await mkdtemp('/var/tmp/daily-ability-test-');
  try {
    await mkdir(`${root}/123`);
    const dimensions = Object.fromEntries(['大歌力','体力','高速处理','精度力','节奏处理','复合处理'].map(key => [key,10.42]));
    const row = (day: string) => ({capturedAt:`${day}T20:00:00+08:00`,dimensions,rating:10.5,sampleCount:25});
    await writeFile(`${root}/123/daily-ability-v1-top20.json`,JSON.stringify({version:1,namespace:'v1-top20',days:{'2026-09-20':row('2026-09-20'),'2026-10-10':row('2026-10-10')}}));
    const reader = createFileScoreReader(root, () => '2026-10-10T12:00:00Z');
    const archive = await readDailyAbilityArchive(reader,'123',7,9,'2026-09-01','2026-10-10');
    assert.equal(archive.length,2); assert.equal(archive[0]!.dimensions.accuracy_power,10.42);
    const stored = {...archive[0]!,id:'100',rating:9.9};
    const today = {...archive[1]!,id:'101',rating:10,capturedAt:'2026-10-10T10:00:00.000Z'};
    const merged=mergeDailyAbilityMeasurements([stored,today],archive,'2026-10-10');
    assert.equal(merged[0]!.rating,9.9);assert.equal(merged[1]!.rating,10.5);
    const weekly = mergeWeeklyAbilityMeasurements([stored,today],archive,'2026-10-10');
    assert.equal(weekly.length,3);
    assert.equal(weekly[0]!.rating,9.9,'past Viewer measurements stay frozen');
    assert.equal(weekly[1]!.id,'101','retain the first observation even on a single-day week');
    assert.equal(weekly[2]!.rating,10.5,'latest same-day archive supplies the endpoint');
    assert.equal((await readDailyAbilityArchive(reader,'456',7,9,'2026-09-01','2026-10-10')).length,0);
    await assert.rejects(readDailyAbilityArchive(reader,'../123',7,9,'2026-09-01','2026-10-10'));
    await writeFile(`${root}/123/daily-ability-v1-top20.json`,'bad');
    await assert.rejects(readDailyAbilityArchive(reader,'123',7,9,'2026-09-01','2026-10-10'));
  } finally { await rm(root,{recursive:true,force:true}); }
});

test('a one-day growth read requests only that day from the score bridge', async () => {
  const { objectReader } = await import('../server/infrastructure/da2/publication.ts');
  const sent: unknown[] = [];
  const pipe = objectReader(async message => {
    sent.push(message);
    return { version: 1, namespace: 'v1-top20', days: {} };
  });
  const reader = { readDailyAbility: async (identity: string, window?: { from: string; to: string }) => {
    assert.equal(identity, '123');
    return pipe.daily(window);
  } };
  const day = '2026-12-15';
  assert.deepEqual(await readDailyAbilityArchive(reader, '123', 7, 9, day, day), []);
  assert.deepEqual(sent, [{ method: 'read-daily', namespace: 'v1-top20', window: { from: day, to: day } }]);
});

test('days without rated charts preserve valid growth measurements on either side', async () => {
  const point = (day: string, sampleCount: number) => ({
    capturedAt: `${day}T14:00:00+08:00`, sampleCount, rating: sampleCount ? 9.5 : 0,
    dimensions: Object.fromEntries(['大歌力','体力','高速处理','精度力','节奏处理','复合处理'].map(key => [key, sampleCount ? 9 : 0])),
  });
  const read = (days: Record<string, unknown>) => readDailyAbilityArchive(
    { readDailyAbility: async () => ({ version: 1, namespace: 'v1-top20', days }) },
    '123', 7, 9, '2026-12-01', '2026-12-07',
  );
  const empty = point('2026-12-02', 0);
  const [gap] = await read({ '2026-12-02': empty });
  assert.equal(gap!.focus, 'insufficient-data');
  assert.equal(gap!.rating, null);
  assert.ok(Object.values(gap!.dimensions).every(value => value === null));
  const archive = await read({
    '2026-12-01': point('2026-12-01', 1),
    '2026-12-02': empty,
    '2026-12-03': point('2026-12-03', 25),
  });
  assert.deepEqual(archive.map(item => [item.sampleCount, item.availabilityState]), [[1, 'limited'], [0, 'insufficient'], [25, 'ready']]);
  await assert.rejects(read({ '2026-12-02': { ...empty, sampleCount: -1 } }), /Invalid daily ability point/);
  await assert.rejects(read({ '2026-12-02': { ...empty, sampleCount: '0' } }), /Invalid daily ability point/);
  await assert.rejects(read({ '2026-12-02': { ...empty, dimensions: {} } }), /Invalid daily ability dimensions/);
});
