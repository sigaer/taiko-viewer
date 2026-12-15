import test from 'node:test';
import assert from 'node:assert/strict';
import {activitySummary} from '../server/infrastructure/da2/activity.ts';

const today = '2026-12-15';
const yesterday = '2026-12-14';
const since = '2026-11-20';

test('activity unifies account and device identities in each original time window', () => {
  const stats = activitySummary(today, since, [
    {day:today, account:'42'},
    {day:today, account:'42'},
    {day:'2026-12-08', account:'18446744073709551612'}
  ], [
    {day:yesterday, device:'same', account:null, suspect:0},
    {day:today, device:'same', account:'42', suspect:0},
    {day:today, device:'other', account:'42', suspect:0},
    {day:today, device:'guest', account:null, suspect:0},
    {day:today, device:'ignored', account:null, suspect:1}
  ]);
  assert.deepEqual([stats.dauToday,stats.dauYesterday,stats.dauLoggedIn,stats.dauAnonymous], [2,1,1,1]);
  assert.deepEqual([stats.wau7d,stats.mau30d,stats.suspectDevicesToday], [2,3,1]);
  assert.equal(stats.activeOn('2026-11-19'),null);
  assert.equal(stats.activeOn('2026-11-21'),0);
});

test('missing visitor history cannot appear as a quiet day', () => {
  assert.throws(() => activitySummary(today, '', [], []), /Missing daily visitor history/);
});
