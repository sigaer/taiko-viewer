import {pageAsyncData} from './fixtures/pageAsyncData.mjs';
import {useAccountDataRefresh} from '../composables/useAccountDataRefresh.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {ref,reactive,watch,nextTick} from 'vue';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
import {component,mount} from './fixtures/batch2ComponentHarness.mjs';
const settle=async()=>{for(let i=0;i<12;i++)await nextTick();};
const hirobaFile=()=>({format:'sakura-hiroba-scores',version:1,taikoNo:'123456789012',complete:true,
 exportedAt:new Date().toISOString(),scope:{genres:[1,2,3,4,5,6,7,8],levels:[4,5]},expectedCharts:1,
 songs:[{song_no:1,level:4,high_score:900000}]});
async function fixture(fn){
 const keys=['useViewerRegion','useNuxtApp','useState','useI18n','useLocalePath','useViewerApiFetch','useViewerSeo','definePageMeta','useAsyncData','useAccountRequestGuard','__batch2Messages','useAccountDataRefresh'];const before=new Map(keys.map(k=>[k,globalThis[k]]));
 const states=new Map([['account-user',ref({id:1})],['account-binding-generation',ref(0)]]),pending=[],messages=[],emits=[],readCalls=[],readRequests=[],held=new Set();
 let firstProfileHook=null;
 let confirmResolve,failRead=false,failCatalog=false,current={id:1,taikoId:'synthetic-A',isManual:false,source:'wahlap'};
 const row={songNo:1455,level:4,title:'Synthetic',titleJp:'Synthetic',highScore:980000,bestScoreRank:5,goodCnt:700,okCnt:7,ngCnt:1,poundCnt:25,stageCnt:12,clearCnt:10,fullComboCnt:3,dondafulComboCnt:0,comboCnt:700,isLocked:false};
 Object.assign(globalThis,{useViewerRegion:()=>({region:ref('cn')}),useAccountDataRefresh,useState:(k,init)=>{if(!states.has(k))states.set(k,ref(init?.()));return states.get(k);},useNuxtApp:()=>({}),useI18n:()=>({t:k=>k,locale:ref('zh')}),useLocalePath:()=>x=>x,useViewerSeo:()=>{},definePageMeta:()=>{},__batch2Messages:{ElMessage:{success:m=>messages.push(['success',m]),error:m=>messages.push(['error',m])},ElMessageBox:{confirm:()=>new Promise(resolve=>{confirmResolve=resolve;})}}});
 globalThis.useViewerApiFetch=()=>async(path,options={})=>{
  if(options.method)return new Promise((resolve,reject)=>pending.push({path,options,resolve,reject}));
  readCalls.push(path);
  if(held.has(path))return new Promise((resolve,reject)=>readRequests.push({path,options,resolve,reject}));
  if(path==='/api/account/bindings?summary=1'){const hook=firstProfileHook;firstProfileHook=null;hook?.();return {bindings:[current],currentBinding:current};}
  if(path==='/api/content/songs'){if(failCatalog)throw {statusCode:503,data:{message:'Synthetic catalog failure'}};return {songs:[{id:1455,song_name:'Synthetic',level_4:10}]};}
  if(failRead)throw {statusCode:503,data:{message:'Synthetic scores failure'}};
  return {currentBinding:current,total:1,page:1,pageSize:25,items:[{...row}]};
 };
 globalThis.useAsyncData=pageAsyncData;
 const raw=(await readFile(new URL('../composables/useAccountRequestGuard.ts',import.meta.url),'utf8')).replace('"vue"',JSON.stringify(new URL('../node_modules/vue/dist/vue.runtime.esm-bundler.js',import.meta.url).href));
 globalThis.useAccountRequestGuard=(await import('data:text/javascript,'+encodeURIComponent(ts.transpileModule(raw,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText))).useAccountRequestGuard;
 let app;
 try{await fn({mount:async(path,props)=>{if (path.startsWith('components/account/')) {
   props.bindingId ??= 1;props.taikoId ??= 'synthetic-A';
  }
  app=await mount(await component(path),props);return app.model;},close:()=>{app?.close();app=null;},states,pending,messages,emits,row,onFirstProfile:fn=>{firstProfileHook=fn;},readCalls,readRequests,held,deactivate:()=>app.deactivate(),activate:()=>app.activate(),confirm:()=>confirmResolve(),binding:b=>{current=b;},fail:value=>{failRead=value;},catalogFail:value=>{failCatalog=value;}});}
 finally{app?.close();for(const [key,value] of before){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}}
}
test('Hiroba import preview rejects another card and posts against the displayed binding',async()=>fixture(async({mount,pending,messages})=>{
 const props=reactive({modelValue:true,bindingId:1,taikoId:'123456789012',bindingSource:'hiroba'});
 const m=await mount('components/account/AccountScoreImportDialog.vue',props);
 m.text=JSON.stringify(hirobaFile());await settle();assert.equal(m.parsed.count,1);assert.equal(m.parsed.browser.taikoNo,props.taikoId);
 props.taikoId='999999999999';await settle();assert.match(m.parsed.error,/不一致/);await m.submit();assert.equal(pending.length,0);
 props.taikoId='123456789012';await settle();const op=m.submit();assert.equal(pending[0].options.headers['x-viewer-binding-id'],'1');
 pending.shift().resolve({created:0,updated:0,unchanged:0,locked:1});await op;assert.match(messages.at(-1)[1],/保留锁定 1/);
}));

test('Hiroba file size failure and stale FileReader callbacks are handled before submission',async()=>fixture(async({mount,states})=>{
 const original=globalThis.FileReader,readers=[];
 globalThis.FileReader=class {constructor(){readers.push(this)}readAsText(){}};
 try{
  const m=await mount('components/account/AccountScoreImportDialog.vue',{modelValue:true,bindingId:1,taikoId:'123456789012',bindingSource:'hiroba'});
  m.readFile({target:{files:[{size:11*1024*1024}],value:'file.json'}});await settle();assert.match(m.parsed.error,/10 MiB/);assert.equal(readers.length,0);
  m.readFile({target:{files:[{size:100}],value:'file.json'}});
  states.get('account-binding-generation').value++;await settle();readers[0].result=JSON.stringify(hirobaFile());readers[0].onload();await settle();
  assert.equal(m.text,'');
 }finally{globalThis.FileReader=original;}
}));
test('actual scores page preserves rows, handles lock failure/success and suppresses stale identity completion',async()=>fixture(async({mount,pending,messages,states})=>{
 const m=await mount('pages/account/songs.vue');assert.equal(m.rows.length,1);assert.equal(m.resultReady,true);
 let op=m.toggleLock(m.rows[0],true);await m.changeBinding(2);assert.equal(pending.length,1,'binding switch waits for the active lock operation');assert.equal(pending[0].path,'/api/account/songs/lock');pending.shift().reject({data:{statusMessage:'Synthetic lock failure'}});await op;assert.equal(m.rows[0].isLocked,false);assert.equal(messages.at(-1)[1],'Synthetic lock failure');
 op=m.toggleLock(m.rows[0],true);pending.shift().resolve({});await op;assert.equal(m.rows[0].isLocked,true);
 op=m.toggleLock(m.rows[0],false);const late=pending.shift();const count=messages.length;states.get('account-user').value=null;await settle();assert.equal(m.rows.length,0);assert.equal(m.editorVisible,false);
 late.resolve({});await op;assert.equal(messages.length,count);assert.equal(m.lockingKey,'');
}));
test('actual scores read failure is distinct from empty, retry recovers; manual delete confirmation cannot cross identities',async()=>fixture(async({mount,fail,binding,states,pending,confirm})=>{
 binding({id:2,taikoId:'synthetic-manual',isManual:true,source:'manual'});const m=await mount('pages/account/songs.vue');
 fail(true);await m.refreshSongs();await settle();assert.equal(m.rows.length,0);assert.match(m.readError,/Synthetic scores failure/);assert.equal(m.resultReady,false);
 fail(false);await m.retryRead();await settle();assert.equal(m.rows.length,1);assert.equal(m.readError,'');
 const op=m.deleteScore(m.rows[0]);states.get('account-binding-generation').value++;confirm();await op;assert.equal(pending.length,0,'stale confirmation must not issue delete');
}));
for(const [file,method] of [['AccountSongEditorDialog','submit'],['AccountScoreImportDialog','submit']])test('actual '+file+' preserves isolated success/error handlers and drops late binding callbacks',async()=>fixture(async({mount,row,pending,messages,states,emits})=>{
 const props=reactive(file==='AccountSongEditorDialog'?{modelValue:true,mode:'edit',initialSong:row,songCatalog:[],isManual:false}:{modelValue:true});props['onUpdate:modelValue']=v=>{emits.push(v);props.modelValue=v;};props.onSaved=()=>emits.push('saved');props.onImported=()=>emits.push('imported');
 const m=await mount('components/account/'+file+'.vue',props);
 if(file==='AccountScoreImportDialog')m.text=JSON.stringify({scoreInfo:[{song_no:1455,level:4,high_score:980000}]});
 let op=m[method]();assert.equal(pending.length,1);pending.shift().reject({data:{statusMessage:'Synthetic save failure'}});await op;assert.equal(messages.at(-1)[1],'Synthetic save failure');
 op=m[method]();pending.shift().resolve({created:1,updated:0});await op;assert.ok(messages.some(x=>x[0]==='success'));assert.ok(emits.includes(file==='AccountSongEditorDialog'?'saved':'imported'));
 props.modelValue=true;await settle();if(file==='AccountScoreImportDialog')m.text=JSON.stringify([{song_no:1455,level:4}]);
 op=m[method]();const late=pending.shift();assert.ok(late);const count=messages.length,events=emits.length;states.get('account-binding-generation').value++;late.resolve({created:1});await op;assert.equal(messages.length,count);assert.equal(emits.length,events);
}));
test('actual binding switch hides old results while pending, preserves old binding on failure, then refreshes the new source',async()=>fixture(async({mount,pending,binding,states})=>{
 const m=await mount('pages/account/songs.vue');m.openCreator();assert.equal(m.editorVisible,true);
 let op=m.changeBinding(2);assert.equal(m.rows.length,0);assert.equal(m.editorVisible,false);assert.equal(pending[0].path,'/api/account/bindings/current');pending.shift().reject({data:{statusMessage:'Synthetic binding failure'}});await op;assert.equal(m.currentBinding.id,1);assert.equal(m.rows.length,1);
 op=m.changeBinding(2);binding({id:2,taikoId:'synthetic-manual',isManual:true,source:'manual'});states.get('account-binding-generation').value++;pending.shift().resolve({});await op;await settle();assert.equal(m.currentBinding.id,2);assert.equal(m.resultReady,true);assert.equal(m.sourceHint,'rework.scoreList.hintManual');
}));
test('pending binding switch cannot leave another account busy or emit its completion',async()=>fixture(async({mount,pending,messages,states})=>{
 const m=await mount('pages/account/songs.vue');const op=m.changeBinding(2),late=pending.shift();states.get('account-user').value={id:2};await settle();assert.equal(m.switchingBinding,false);const count=messages.length;late.resolve({});await op;assert.equal(messages.length,count);assert.equal(m.switchingBinding,false);
}));
test('actual manual delete preserves confirmed identity payload and success/error feedback',async()=>fixture(async({mount,pending,messages,binding,confirm})=>{
 binding({id:2,taikoId:'synthetic-manual',isManual:true,source:'manual'});const m=await mount('pages/account/songs.vue');
 let op=m.deleteScore(m.rows[0]);confirm();await settle();assert.equal(pending[0].path,'/api/account/songs/delete');assert.deepEqual(pending[0].options.body,{taikoId:'synthetic-manual',songNo:1455,level:4,confirmed:true});pending.shift().resolve({});await op;assert.equal(messages.at(-1)[0],'success');
 op=m.deleteScore(m.rows[0]);confirm();await settle();pending.shift().reject({data:{statusMessage:'Synthetic delete failure'}});await op;assert.equal(messages.at(-1)[1],'Synthetic delete failure');assert.equal(m.rows.length,1);
}));
test('actual creator keeps catalog validation, source endpoint and score payload',async()=>fixture(async({mount,pending,messages})=>{
 const song={id:1455,song_name:'Synthetic',level_4:10};const m=await mount('components/account/AccountSongEditorDialog.vue',{modelValue:true,mode:'create',songCatalog:[song],isManual:false});
 await m.submit();assert.equal(pending.length,0);assert.equal(messages.at(-1)[0],'error');m.handleCatalogSelect({song});m.form.high_score=987654;await settle();const op=m.submit();assert.equal(pending[0].path,'/api/account/songs/create');assert.equal(pending[0].options.body.songNo,1455);assert.equal(pending[0].options.body.level,4);assert.equal(pending[0].options.body.values.high_score,987654);pending.shift().resolve({});await op;assert.equal(messages.at(-1)[0],'success');
}));
test('manual create/edit completes before its own real API generation broadcast, but rejects external identity changes',async()=>fixture(async({mount,pending,messages,states,emits})=>{
 const beforeFetch=globalThis.$fetch;
 const source=await readFile(new URL('../composables/useViewerApiFetch.ts',import.meta.url),'utf8');
 globalThis.useViewerApiFetch=(await import('data:text/javascript,'+encodeURIComponent(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText))).useViewerApiFetch;
 // Transport only: ofetch invokes onResponse after parsing, before resolving.
 globalThis.$fetch=(path,options)=>new Promise((resolve,reject)=>pending.push({path,options,reject,resolve:value=>{options.onResponse?.({response:{ok:true,_data:value}});resolve(value);}}));
 try{
  const song={id:1455,song_name:'Synthetic',level_4:10};const props=reactive({modelValue:true,mode:'edit',initialSong:{songNo:1455,level:4,highScore:980000},songCatalog:[song],isManual:true});
  props['onUpdate:modelValue']=value=>{props.modelValue=value;};props.onSaved=()=>emits.push('saved');
  const m=await mount('components/account/AccountSongEditorDialog.vue',props);
  for(const mode of ['edit','create']){
   props.mode=mode;props.modelValue=true;await settle();if(mode==='create')m.handleCatalogSelect({song});
   const generation=states.get('account-binding-generation').value,events=emits.length,op=m.submit();assert.equal(pending[0].path,'/api/account/manual');assert.equal(pending[0].options.body.action,'score-upsert');pending.shift().resolve({});await op;
   assert.equal(states.get('account-binding-generation').value,generation);assert.equal(states.get('account-score-generation').value,mode==='edit'?1:2);assert.equal(emits.length,events+1);assert.equal(props.modelValue,false);assert.equal(m.saving,false);assert.equal(messages.at(-1)[0],'success');
  }
  props.mode='edit';props.modelValue=true;await settle();let op=m.submit(),late=pending.shift(),count=messages.length,events=emits.length;states.get('account-binding-generation').value++;late.resolve({});await op;assert.equal(messages.length,count);assert.equal(emits.length,events);
  props.modelValue=false;await settle();props.modelValue=true;await settle();const generation=states.get('account-binding-generation').value;op=m.submit();pending.shift().reject({data:{statusMessage:'Synthetic manual save failure'}});await op;assert.equal(states.get('account-binding-generation').value,generation);assert.equal(m.saving,false);assert.equal(messages.at(-1)[1],'Synthetic manual save failure');
 }finally{if(beforeFetch===undefined)delete globalThis.$fetch;else globalThis.$fetch=beforeFetch;}
}));
test('actual score navigation keeps each chart difficulty and uses the server custom flag',async()=>fixture(async({mount})=>{
 const m=await mount('pages/account/songs.vue');const row=m.rows[0];
 for(const level of [1,2,3,4,5])assert.deepEqual(m.scoreSongPath({...row,level,isCustom:false}),{path:'/songs/1455',query:{difficulty:level}});
 assert.equal(m.scoreSongPath({...row,isCustom:true}),null,'custom title must not offer a missing catalog destination');
 assert.equal(m.scoreSongPath({...row,songNo:900001,isCustom:false,title:'ID 900001',titleJp:''}),null,'untitled import absent from catalog has no detail destination');
}));
test('catalog failure preserves valid scores, reports independently, retries and retains known destinations on refresh failure',async()=>fixture(async({mount,catalogFail})=>{
 catalogFail(true);const m=await mount('pages/account/songs.vue');await settle();assert.equal(m.rows.length,1);assert.equal(m.resultReady,true);assert.match(m.catalogReadError,/Synthetic catalog failure/);assert.equal(m.scoreSongPath(m.rows[0]),null);
 catalogFail(false);await m.refreshCatalog();await settle();assert.equal(m.catalogReadError,'');assert.equal(m.rows.length,1);assert.deepEqual(m.scoreSongPath(m.rows[0]),{path:'/songs/1455',query:{difficulty:4}});
 catalogFail(true);await m.refreshCatalog();await settle();assert.equal(m.rows.length,1);assert.match(m.catalogReadError,/Synthetic catalog failure/);assert.ok(m.scoreSongPath(m.rows[0]),'previously read catalog membership remains usable');
}));
test('scores invalidate on sync generation, defer cached reads and reload the current binding once on return',async()=>fixture(async({mount,states,binding,deactivate,activate,readCalls})=>{
 const m=await mount('pages/account/songs.vue');assert.equal(m.resultReady,true);const before=readCalls.length;
 deactivate();states.get('account-home-generation').value++;await settle();assert.equal(m.rows.length,0);assert.equal(m.profileStatus,'idle');assert.equal(readCalls.length,before);
 binding({id:2,taikoId:'synthetic-B',isManual:false,source:'wahlap'});states.get('account-binding-generation').value++;
 activate();await settle();assert.equal(m.currentBinding.id,2);assert.equal(m.rows.length,1);assert.equal(m.resultReady,true);
 const data=m.songsData;activate();await settle();assert.equal(m.songsData,data,'unchanged activation retains its current result');assert.deepEqual(readCalls.slice(before),['/api/account/bindings?summary=1','/api/account/songs']);
}));

test('late scores cannot replace the refreshed current account and binding after sync',async()=>fixture(async({mount,states,held,readRequests,row})=>{
 const m=await mount('pages/account/songs.vue');held.add('/api/account/songs');
 const oldRun=m.refreshSongs();await settle();const old=readRequests.shift();
 states.get('account-home-generation').value++;await settle();assert.equal(m.rows.length,0);assert.equal(readRequests.length,1);
 readRequests.shift().resolve({currentBinding:{id:1},total:1,items:[{...row,highScore:999999}]});await settle();assert.equal(m.rows[0].highScore,999999);
 old.resolve({currentBinding:{id:1},total:1,items:[{...row,highScore:1}]});await oldRun;assert.equal(m.rows[0].highScore,999999);
 const later=m.refreshSongs();await settle();const stale=readRequests.shift();states.get('account-user').value={id:2};await settle();
 readRequests.shift().resolve({currentBinding:{id:1},total:1,items:[{...row,highScore:888888}]});await settle();stale.reject(Error('old account'));await later;assert.equal(m.rows[0].highScore,888888);assert.equal(m.readError,'');
}));

test('sync during initial score-page setup recovers current data without leaving a stale profile',async()=>fixture(async({mount,states,onFirstProfile,readCalls})=>{
 onFirstProfile(()=>{states.get('account-home-generation').value++;});
 const m=await mount('pages/account/songs.vue');await settle();assert.equal(m.resultReady,true);assert.equal(m.rows.length,1);
 assert.equal(readCalls.filter(p=>p==='/api/account/bindings?summary=1').length,2);
}));

test('leaving scores cancels only its GET; catalog and a submitted score write survive', async () => fixture(async ({ mount, pending, held, readRequests, deactivate, activate }) => {
 const m = await mount('pages/account/songs.vue');
 const writing = m.toggleLock(m.rows[0], true); const write = pending.shift();
 held.add('/api/account/songs'); held.add('/api/content/songs');
 const reading = m.refreshSongs(), catalog = m.refreshCatalog(); await settle();
 const scoreRead = readRequests.find(r => r.path === '/api/account/songs');
 const catalogRead = readRequests.find(r => r.path === '/api/content/songs');
 deactivate(); await reading;
 assert.equal(scoreRead.options.signal.aborted, true);
 assert.equal(catalogRead.options.signal.aborted, false, 'shared catalog stays live');
 assert.equal(write.options.signal, undefined, 'write has no page-owned cancellation');
 write.resolve({}); await writing;
 catalogRead.resolve({ songs: [] }); await catalog;
 activate(); await settle();
 assert.equal(readRequests.filter(r => r.path === '/api/account/songs').length, 2, 'cancelled GET resumes once');
}));

test('manual chart selection uses the active language and excludes unavailable courses',async()=>fixture(async({mount,pending,messages})=>{
 const locale=ref('ja');
 globalThis.useI18n=()=>({locale,t:key=>key==='difficulty.5'?(locale.value==='ja'?'おに（裏）':'里谱'):key});
 const song={id:1455,song_name:'Synthetic',level_1:0,level_2:'-',level_3:11,level_5:'10'};
 const missing={id:1456,song_name:'No courses',level_4:'-'};
 const m=await mount('components/account/AccountSongEditorDialog.vue',{modelValue:true,mode:'create',songCatalog:[song,missing],isManual:true});
 m.handleCatalogSelect({song});await settle();
 assert.deepEqual(m.availableLevelOptions,[{value:5,label:'おに（裏） ★10'}]);
 assert.equal(m.form.level,5);
 locale.value='zh';await settle();assert.equal(m.availableLevelOptions[0].label,'里谱 ★10');
 m.handleCatalogSelect({song:missing});await settle();await m.submit();
 assert.equal(pending.length,0);assert.equal(messages.at(-1)[1],'arcade.noCourse');
}));
