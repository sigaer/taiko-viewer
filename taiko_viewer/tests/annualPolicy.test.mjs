import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from "node:fs/promises";
import {build} from 'esbuild';
test('operator policy switches live, fails closed, and separates generation/render pauses',async()=>{
 const result=await build({
  entryPoints:['server/services/account/annual-summary/policy.ts'],bundle:true,platform:'node',
  format:'esm',write:false,alias:{'~':process.cwd()},plugins:[{name:'annual-policy',setup(builder){
   builder.onLoad({filter:/\/da2\/annual\.ts$/},()=>({
    contents:'export const annual={loadPolicy:async()=>globalThis.annualPolicy}'
   }));
   builder.onLoad({filter:/\/annualRetirement\.ts$/},()=>({
    contents:'export let annualRetired=false'
   }));
  }}]
 });
 const m=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));
 try {
  globalThis.annualPolicy={mode:'invite',pauseGeneration:false,pauseRendering:false};
  assert.deepEqual(await m.readAnnualPolicy(),m.DEFAULT_ANNUAL_POLICY);
  globalThis.annualPolicy={mode:'public',pauseGeneration:true,pauseRendering:false};
  assert.equal((await m.readAnnualPolicy()).mode,'public');
  await assert.rejects(m.assertAnnualTaskAllowed('generation'),e=>e.statusCode===503&&e.data.code==='ANNUAL_GENERATION_PAUSED');
  await m.assertAnnualTaskAllowed('rendering');
  globalThis.annualPolicy={mode:'public',pauseGeneration:false,pauseRendering:true,refreshImports:true,archiveFallback:true};
  await m.assertAnnualTaskAllowed('generation');
  await assert.rejects(m.assertAnnualTaskAllowed('rendering'),e=>e.statusCode===503&&e.data.code==='ANNUAL_RENDERING_PAUSED');
  assert.equal((await m.readAnnualPolicy()).refreshImports,true);
  assert.equal((await m.readAnnualPolicy()).archiveFallback,true);
  for (const value of [null,{mode:'public'}]) {
   globalThis.annualPolicy=value;
   await assert.rejects(m.readAnnualPolicy(),e=>e.statusCode===503&&e.data.code==='ANNUAL_POLICY_UNAVAILABLE');
  }
 } finally { delete globalThis.annualPolicy; }
});
test('the frozen reporting period remains readable after cutoff and rejects unknown versions',async()=>{
 const root=await mkdtemp('/var/tmp/annual-window-unit-');
 try{
  await build({entryPoints:['server/services/account/annual-summary/constants.ts'],outfile:root+'/constants.mjs',bundle:true,platform:'node',format:'esm',alias:{'~':process.cwd()}});
  const m=await import(root+'/constants.mjs');const before=Date.now;
  try{Date.now=()=>Date.parse('2027-01-01T00:00:00Z');assert.equal(m.resolveAnnualVersion('annual_2026').endDate,'2026-09-30');assert.equal(m.getAnnualGeneratorVersion().endExclusive,'2026-10-01');assert.equal(m.getAnnualGeneratorVersion().timezone,'Asia/Shanghai');assert.equal(m.resolveAnnualVersion('annual_2027'),null);assert.equal(m.ANNUAL_ALGORITHM_VERSION,'annual-observation-v4.5.4');}finally{Date.now=before;}
 }finally{await rm(root,{recursive:true,force:true});}
});

test('annual async errors use the captured translator without calling setup composables',async()=>{
 const {transform}=await import('esbuild');const {readFile}=await import('node:fs/promises');
 const {code}=await transform(await readFile('utils/viewerError.ts','utf8'),{loader:'ts',format:'esm'});
 const {resolveViewerError}=await import('data:text/javascript,'+encodeURIComponent(code));
 const t=(key,fallback)=>fallback||key;
 await Promise.resolve();
 assert.equal(await resolveViewerError({statusCode:503,data:{statusMessage:'年度报告新生成已暂停，请稍后重试'}},'fallback',t),'年度报告新生成已暂停，请稍后重试');
 assert.equal(await resolveViewerError({statusCode:403},'fallback',t),'暂无权限查看该数据');
});
