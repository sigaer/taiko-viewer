import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { emptyLedger, extendLedger } from '../utils/dailyProgress.ts';
import { resolveWeeklyGrowthWindow } from '../server/services/growth-weekly/range.ts';
import { resolveSkillPassportRange } from '../server/services/growth-passport/range.ts';

// Bundle the actual report services and replace the storage boundaries only.
async function services() {
  const result = await build({
    stdin: { resolveDir: process.cwd(), contents: [
      'growth-weekly/service', 'growth-passport/service', 'growth-history/service',
      'home-projection/service', 'home-projection/checkpoint'
    ].map(name => "export * from './server/services/" + name + ".ts';").join('\n') },
    platform: 'node', format: 'esm', bundle: true, write: false, alias: { '~': process.cwd() },
    banner: { js: "import {createRequire} from 'node:module'; const require=createRequire(" + JSON.stringify(import.meta.url) + ");" },
    plugins: [{ name: 'report-fixture', setup(builder) {
      const stub = (filter, code) => builder.onLoad({filter}, () => ({contents: 'const s=globalThis.reportFixture;' + code}));
      stub(/\/internal\/account\/shared\.ts$/, 'export const getCurrentBindingRow=async()=>s.binding;');
      stub(/\/utils\/account-db\.ts$/, 'export const productStore=()=>({});');
      stub(/\/taiko-domain\/publication\.ts$/, 'export const scorePublication=()=>s.publication,withDomainScoreRead=async(_,fn)=>fn();');
      stub(/\/taiko-domain\/read\.ts$/, 'export const getDomainScoreReader=()=>s.reader;');
      stub(/\/taiko-publication\/client\.ts$/, 'export class PublicationUnavailableError extends Error {}');
      stub(/\/da2\/catalog\.ts$/, 'export const publishedIdentities=async()=>new Map();');
      stub(/\/da2\/home-projection\.ts$/, 'export const homeRow=async(key,full)=>s.row(key,full);');
      stub(/\/da2\/measurements\.ts$/, 'export const currentPoint=async()=>s.point(), points=async()=>[], coverage=async()=>({measurementDays:0}),insertPoint=()=>{throw Error()};');
      stub(/\/da2\/growth-recent\.ts$/, 'export const recentCursor=async()=>null;');
      stub(/\/growth-history\/goals\.ts$/, 'export const loadGoalFacts=async()=>{s.goals++;return []};');
      stub(/\/growth-recent\/service\.ts$/, 'export const mergeRecentFacts=()=>[], RECENT_FACT_LIMIT=24;');
      stub(/\/account\/growth\.ts$/, 'export const overviewGoals=()=>({}), recordMeasurement=()=>{},getPlayerGrowthOverview=async()=>{s.replays++;return s.overview};');
      stub(/\/home-projection\/build\.ts$/, 'export const homeVersion=async()=>({model:"v2"}),buildOnce=async()=>s.build(),projectRecent=()=>{};');
      stub(/\/content\/songs\.ts$/, 'export const getSongCatalog=async()=>[];');
      stub(/\/goals\/snapshot\.ts$/, 'export const readGoalSnapshot=async()=>({current:{songs:s.songs},revision:"r1"});');
    }}]
  });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));
}

test('weekly, passport and 90-day history share one verified report, keeping goals and measurements live', async t => {
  const time = '2026-12-23 20:01:00';
  const songs = [1,2,3].map(song_no => ({song_no, level:4, high_score:980000, stage_cnt:2,
    clear_cnt:2, full_combo_cnt:1, dondaful_combo_cnt:0, good_cnt:95, ok_cnt:5, ng_cnt:0, combo_cnt:100, best_score_rank:7, highscore_datetime:time, update_datetime:time}));
  const snapshots = ['2026-12-20 15:00:00','2026-12-23 14:00:00','2026-12-23 20:45:00']
    .map((timestamp,i) => ({timestamp,source:'wahlap',full:i===0,songs:i===2?songs:[],revision:'r'+i}));
  const evidence = {snapshots, truncated:false, fromDay:'2026-12-20', toDay:'2026-12-23', invalidFiles:0, filesRead:3};
  const ledger = emptyLedger();
  const title = song => '#' + song.song_no;
  assert.ok(extendLedger(ledger, snapshots, title));
  const versions = snapshots.map((_, i) => 'data_2026122'+i+'_000000.json:'+i);
  const files = Object.fromEntries(versions.map(version => {
    const [name,sha256] = version.split(':');
    return ['history/'+name,{sha256}];
  }));
  const s = globalThis.reportFixture = {
    binding:{id:7,taiko_id:'900001',source:'wahlap'}, songs, publication:{files:{...files,current:{sha256:'r1'}}},
    overview:{profileId:'7',scoreRevision:'r1',todayPlan:{items:[]},playerState:{dataSufficiency:'insufficient',skills:[]}},
    goals:0, visits:0, archives:0, replays:0,
    point(){this.visits++;return {};},
    reader:{currentExists:async()=>true,readDailyAbility:async()=>{s.archives++;return undefined;}},
    row(key,full){assert.equal(key.user,1);assert.equal(key.binding,7);assert.equal(full,true);
      return {stamp:'v1',summary:{overview:this.overview},checkpoint:this.bytes};}
  };
  t.after(()=>{delete globalThis.reportFixture;});
  const api = await services();
  s.bytes = await api.encodeCheckpoint(api.reportState({...evidence,ledger,cursor:{versions,state:new Map()},observations:[]},songs,title));
  const now = new Date('2026-12-25T04:00:00Z');
  const week = resolveWeeklyGrowthWindow({}, now);
  const recap = await api.getWeeklyGrowthRecap(1,week);
  assert.equal(recap.totals.fc,3);
  assert.equal(recap.coverage.scoreHistoryState,'complete');
  await api.getSkillPassport(1,resolveSkillPassportRange({range:365},now));
  const range = {...week,from:'2026-09-27',days:90,fromUtc:'2026-09-26T16:00:00Z'};
  const history = await api.getGrowthHistory(1,range,{readProjection:api.readReport});
  assert.equal(history.coverage.scoreHistoryState,'partial');
  assert.deepEqual([s.visits,s.goals,s.archives,s.replays],[2,3,2,0]);
  assert.deepEqual(history,await api.getGrowthHistory(1,range,{loadScoreEvidence:async()=>evidence}));
  const report = await api.readReport(1,s.binding,'check');
  assert.equal(s.visits,2);
  for (const mismatch of [{user:2},{binding:{...s.binding,id:8}}]) {
    await assert.rejects(api.getGrowthHistory(1,week,{projection:{...report,...mismatch}}),{statusCode:409});
  }
  const good = s.bytes;
  s.bytes=Buffer.from('broken');
  assert.equal(await api.readReport(1,s.binding,'visit'),null);
  s.bytes=good;
  s.publication.files.current.sha256='changed';
  assert.equal(await api.readReport(1,s.binding,'visit'),null);
  let builds=0;
  s.build=()=>{builds++;return {overview:s.overview};};
  s.row=()=>({stamp:builds?'new':'old',summary:builds?{overview:s.overview}:null,checkpoint:good});
  s.publication.files.current.sha256='r1';
  assert.equal(await api.readReport(1,s.binding,'check'),null);
  assert.equal(builds,0);
  assert.equal(await api.readReport(1,s.binding,'visit'),null);
  assert.equal(builds,1);
});
