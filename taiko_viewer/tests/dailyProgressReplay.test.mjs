import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {fixtures} from './fixtures/dailyProgressReplay.mjs';
import {replayOverview} from './fixtures/growthReplayHarness.mjs';
const report=[];
for(const fixture of fixtures)test(`authoritative replay: ${fixture.id}`,async()=>{
 const {overview,counters}=await replayOverview(fixture);
 const p=overview.dailyProgress;
 const actual={attendance:p.attendance,uniqueCharts:p.uniqueCharts,facts:p.events.map(e=>e.facts)};
 const pass=JSON.stringify(actual)===JSON.stringify(fixture.expected);
 report.push({fixture:fixture.id,inputSnapshots:fixture.snapshots,expected:fixture.expected,actual,result:pass?'PASS':'FAIL'});
 assert.deepEqual(actual,fixture.expected);
 assert.equal(p.calendarDay,'2026-09-17');
 assert.deepEqual(counters,{compute:1,current:1,catalog:1,historyLoads:1,replays:1,measurements:1});
 for(const event of p.events)assert.match(event.title,/^Replay Song (Alpha|Beta)$/);
});
test('one score publication is computed once however often home is opened',async()=>{
 const a='a'.repeat(32),b='b'.repeat(32);
 const {overviews,counters}=await replayOverview(fixtures[0],'ready','success',{commits:[a,a,a,b,a]});
 // a, then b; coming back to a is still within its lifetime.
 assert.equal(counters.compute,2);
 assert.equal(counters.current,5);
 assert.equal(counters.historyLoads,2);
 assert.equal(counters.replays,2);
 for(const overview of overviews){
  assert.deepEqual(overview.playerState,overviews[0].playerState);
  assert.deepEqual(overview.todayPlan,overviews[0].todayPlan);
  assert.deepEqual(overview.dailyProgress,overviews[0].dailyProgress);
 }
});
test('Shanghai midnight invalidates the day even with the same publication',async()=>{
 const {overviews,counters}=await replayOverview(fixtures[0],'ready','success',{
  commits:['a','a','a'],clocks:['2026-09-17T15:59:59Z','2026-09-17T16:00:00Z','2026-09-17T16:01:00Z']
 });
 assert.deepEqual(overviews.map(o=>o.dailyProgress.calendarDay),['2026-09-17','2026-09-18','2026-09-18']);
 assert.equal(counters.historyLoads,2);
 assert.equal(counters.compute,1);
});
test('without a score publication nothing is kept',async()=>{
 const {counters}=await replayOverview(fixtures[0],'ready','success',{commits:[null,null]});
 assert.equal(counters.compute,2);
});
test('the computation does not wait for the history replay',async()=>{
 const {overview,counters}=await replayOverview(fixtures[0],'ready','success',{gated:true});
 assert.equal(counters.compute,1);
 assert.equal(overview.dailyProgress.calendarDay,'2026-09-17');
});
test.after(async()=>{await mkdir('/var/tmp/growth-closure',{recursive:true});await writeFile('/var/tmp/growth-closure/replay.json',JSON.stringify(report,null,2));});

for(const locale of ['zh','ja'])test(`growth replay event translations: ${locale}`,async()=>{
 const messages=JSON.parse(await readFile(new URL(`../locales/${locale}.json`,import.meta.url),'utf8'));
 const growth=messages.home.growth;
 const types=new Set(fixtures.flatMap(f=>f.expected.facts.flatMap(fs=>fs.map(fact=>fact.type))));
 for(const type of types){
  assert.equal(typeof growth.events[type],'string',`${locale} missing event ${type}`);
  assert.ok(growth.events[type].trim(),`${locale} empty event ${type}`);
  if(['score-pb','ng-reduced','combo-improved','rank-upgrade'].includes(type))assert.ok(growth.factLabels[type]?.trim(),`${locale} missing fact label ${type}`);
 }
 assert.doesNotMatch(growth.events['rank-upgrade'],/段位/);
 assert.match(growth.playedSummary,/\{count\}/);
 assert.doesNotMatch(JSON.stringify(growth),/推荐歌曲取得进步|接下来先练|练这三首|次は.*を練習/);
});
