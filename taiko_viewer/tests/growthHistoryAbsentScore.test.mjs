import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {build} from 'esbuild';

// What the publication reader answers for a source that has no score object.
const absent=()=>Object.assign(new Error('Score object is absent'),{code:'ENOENT'});
let serial=0;
async function history(binding,hasCurrent){
 const root=await mkdtemp('/var/tmp/growth-history-absent-');const key=`__growth_history_absent_${++serial}`;
 const calls=[];
 globalThis[key]={binding,reader:{
  currentExists:async()=>{calls.push('currentExists');return hasCurrent;},
  readCurrent:async()=>{calls.push('readCurrent');if(!hasCurrent)throw absent();
   return {current:{songs:[]},raw:'{}',revision:'r1',capturedAt:'2026-12-18T00:00:00.000Z'};},
  historyDirectoryVersion:async()=>{calls.push('historyDirectoryVersion');if(!hasCurrent)throw absent();return 'publication-v1:1:c';}
 }};
 try{
  const source=`const s=globalThis[${JSON.stringify(key)}];`;
  const dependencies={name:'growth-history-absent',setup(builder){
   const stub=(filter,contents)=>builder.onLoad({filter},()=>({contents:source+contents}));
   stub(/\/taiko-domain\/read\.ts$/,'export const getDomainScoreReader=()=>s.reader;export const readCurrentWithEvidence=()=>{throw Error("unexpected evidence read")};');
   stub(/\/taiko-domain\/publication\.ts$/,'export const withDomainScoreRead=async(_,fn)=>fn();');
   stub(/\/internal\/account\/shared\.ts$/,'export const getCurrentBindingRow=async()=>s.binding;');
   stub(/\/utils\/account-db\.ts$/,'export const productStore=()=>({});');
   stub(/\/content\/songs\.ts$/,'export const getSongCatalog=async()=>[];');
   stub(/\/goals\/provenance\.ts$/,'export const verifiedGoalProvenance=()=>null;');
   // The real loader asks for the history directory version before any file.
   stub(/\/growth-history\/evidence\.ts$/,`export const loadGrowthScoreEvidence=async id=>{
    await s.reader.historyDirectoryVersion(id);
    return {snapshots:[],observations:[],totalFiles:0,filesRead:0,invalidFiles:0,truncated:false,fromDay:null,toDay:null};
   };`);
   stub(/\/growth-history\/goals\.ts$/,'export const loadGoalFacts=async()=>[];');
   stub(/\/growth-history\/measurements\.ts$/,'export const readGrowthMeasurements=async()=>[];');
   stub(/\/growth-history\/daily-archive\.ts$/,'export const readDailyAbilityArchive=async()=>[];export const mergeWeeklyAbilityMeasurements=stored=>stored;');
  }};
  await build({stdin:{contents:"export {getGrowthHistory} from './server/services/growth-history/service.ts';export {resolveGrowthHistoryRange} from './server/services/growth-history/range.ts';",resolveDir:process.cwd(),loader:'ts'},
    bundle:true,platform:'node',format:'esm',alias:{'~':process.cwd()},plugins:[dependencies],outfile:root+'/service.mjs',logLevel:'silent',
    banner:{js:"import {createRequire} from 'node:module'; const require=createRequire(import.meta.url);"}});
  const {getGrowthHistory,resolveGrowthHistoryRange}=await import(root+'/service.mjs');
  const info=console.info;console.info=()=>{};
  try{return {calls,...await getGrowthHistory(1,resolveGrowthHistoryRange({days:7})).then(value=>({value}),error=>({error}))};}
  finally{console.info=info;}
 }finally{delete globalThis[key];await rm(root,{recursive:true,force:true});}
}
const synced={id:7,source:'wahlap',taiko_id:'114514'};

test('History answers 404 with the sync hint when the bound source has no score data',{timeout:30000},async()=>{
 const {error,calls}=await history(synced,false);
 assert.equal(error?.statusCode,404,'an absent score object must not surface as an unhandled 500');
 assert.equal(error.statusMessage,'未找到本地成绩数据，请先在「多端同步」更新数据');
 assert.deepEqual(calls,['currentExists'],'nothing is read once the source is known to be empty');
});

test('History still replays a bound source that has score data',{timeout:30000},async()=>{
 const {value,error,calls}=await history(synced,true);
 assert.equal(error,undefined);
 assert.equal(value.profileId,'7');
 assert.deepEqual(value.facts,[]);
 assert.ok(calls.includes('readCurrent')&&calls.includes('historyDirectoryVersion'));
});

test('History of a manual profile does not depend on a score object',{timeout:30000},async()=>{
 const {value,error,calls}=await history({id:8,source:'manual',taiko_id:'manual_8'},false);
 assert.equal(error,undefined);
 assert.equal(value.profileId,'8');
 assert.deepEqual(calls,[]);
});
