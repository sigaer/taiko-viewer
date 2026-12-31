import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { hirobaBrowserProfile } from './fixtures/hirobaBrowserProfiles.mjs';
import sharp from 'sharp';
import { build } from 'esbuild';
import { parse, compileScript } from '@vue/compiler-sfc';
import { accountPublicationFixture } from './fixtures/accountScorePublicationHarness.mjs';

const id='123456789012', other='999999999999';
const browserProfile = hirobaBrowserProfile(process.env.HIROBA_BROWSER_PROFILE || 'android-chromium');
const user=n=>`<!doctype html><html><body><div id="mydon_area"><img src="imgsrc_titleplate.php"><img src="imgsrc_danlabel.php?taiko_no=${n}"><div>称号</div><div><div>合成玩家</div></div><div class="detail"><p>太鼓番：${n}</p></div></div></body></html>`;
const list=genre=>`<!doctype html><html><body><div class="contentBox"><div class="songName">合成歌曲</div><div class="buttonList">${genre===1
  ? '<a href="/score_detail.php?song_no=1&level=4&genre=1"><img class="crown oni" src="/crown_button_gold_640.png"></a>'
  : '<img class="crown" src="/crown_button_none_640.png">'}</div></div></body></html>`;
const detail=`<!doctype html><html><body><div class="scoreDetailStatus"><img class="crown" src="/crown_large_gold_640.png"><img class="best_score_icon" src="/best_score_rank_6_640.png"></div><span class="high_score">987,654点</span><span class="good_cnt">900</span><span class="ok_cnt">2</span><span class="ng_cnt">0</span><span class="combo_cnt">899</span><span class="pound_cnt">20</span><span class="stage_cnt">5</span><span class="full_combo_cnt">2</span><div class="scoreDetailTable"><span class="section_crown"></span><span class="section_lavel"></span><span class="high_score">100点</span></div></body></html>`;
let browser, script, parserScript, receiverHtml;
before(async()=>{
 browser=await browserProfile.engine.launch({headless:true,...browserProfile.launch});
 script=await readFile(new URL('../public/userscripts/hiroba-export.user.js',import.meta.url),'utf8');
 parserScript=(await build({entryPoints:[new URL('../lib/hiroba-export/parser.mjs',import.meta.url).pathname],bundle:true,format:'iife',globalName:'HirobaParser',write:false})).outputFiles[0].text;
 const root=new URL('../',import.meta.url).pathname;
 const {descriptor}=parse(await readFile(new URL('../pages/account/hiroba-import.vue',import.meta.url),'utf8'));
 const component=compileScript(descriptor,{id:'receiver-fixture',inlineTemplate:true}).content;
 const entry=`import {createApp,ref,h} from 'vue';import Receiver from 'receiver-fixture';
 window.definePageMeta=()=>{};window.useHead=()=>{};const ja=location.pathname.startsWith('/ja/');window.useI18n=()=>({locale:ref(ja?'ja':'zh'),t:k=>k});window.useLocalePath=()=>p=>ja?'/ja'+p:p;
 window.useAccountRequestGuard=()=>({capture:()=>1,current:()=>true});window.useViewerApiFetch=()=>window.__hirobaApi;
 createApp(Receiver).component('NuxtLink',{props:['to'],setup(p,{slots}){return()=>h('a',{href:p.to},slots.default?.())}}).mount('#app');`;
 const bundle=(await build({absWorkingDir:root,stdin:{contents:entry,resolveDir:root},bundle:true,format:'iife',write:false,alias:{'~':root},
  plugins:[{name:'receiver-fixture',setup(b){b.onResolve({filter:/^receiver-fixture$/},()=>({path:'component',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:component,loader:'ts',resolveDir:root}));}}]})).outputFiles[0].text;
 receiverHtml=`<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${descriptor.styles.map(s=>s.content).join('\n')}</style><div id="app"></div><script>${bundle.replaceAll('</script','<\\/script')}</script></html>`;
});
after(async()=>{await browser?.close();});

async function fixture(fn, receiver, locale = 'zh-CN') {
 const context=await browser.newContext({...browserProfile.context,locale,acceptDownloads:true});
 const page=await context.newPage(), calls=[];
 let profileCalls=0, malformed=false, switchCard=false, slow=false;
 await page.addInitScript(()=>{
  const RealDate=Date;
  window.Date=class extends RealDate {constructor(...args){super(...(args.length?args:['2026-10-11T01:00:00.000Z']))}static now(){return new RealDate('2026-10-11T01:00:00.000Z').getTime()}};
 });
 await context.addCookies([{name:'synthetic-cookie',value:'synthetic-private-cookie',domain:'donderhiroba.jp',path:'/'}]);
 if(receiver)await context.exposeBinding('__hirobaApi',(_source,path,options)=>receiver(path,options));
 await context.route('**/*',async route=>{
  const url=new URL(route.request().url());calls.push(url.origin+url.pathname);
  if(receiver && url.origin==='https://viewer.sakura-bot.cn')return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:receiverHtml});
  if(url.origin!=='https://donderhiroba.jp')return route.abort();
  if(slow)await new Promise(resolve=>setTimeout(resolve,1000));
  if(['/imgsrc_titleplate.php','/imgsrc_danlabel.php'].includes(url.pathname))
    return route.fulfill({status:200,contentType:'image/png',body:await sharp({create:{width:290,height:48,channels:4,background:'#557799'}}).png().toBuffer()});
  let body;
  if(url.pathname==='/mypage_top.php')body=user(switchCard && ++profileCalls>1 ? other : id);
  else if(url.pathname==='/score_list.php')body=list(Number(url.searchParams.get('genre')));
  else if(url.pathname==='/score_detail.php')body=malformed?'<html><body>Login required</body></html>':detail;
  else return route.abort();
  await route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:body.replace('<html>','<html><meta name="viewport" content="width=device-width,initial-scale=1">')});
 });
 try{
  await page.goto('https://donderhiroba.jp/mypage_top.php');
  await page.addScriptTag({content:script});
  const panel=page.locator('#sakura-hiroba-export');
  await fn({page,panel,calls,malformed:()=>{malformed=true;},switchCard:()=>{switchCard=true;profileCalls=0;},slow:()=>{slow=true;}});
 }finally{await context.close();}
}

test('real userscript exports JSON on mobile and the actual importer accepts it without locks',async()=>fixture(async({page,panel,calls})=>{
 await panel.locator('[data-start]').click();
 await panel.locator('[data-download]:enabled').waitFor({timeout:20000});
 const downloadPromise=page.waitForEvent('download');await panel.locator('[data-download]').click();
 const download=await downloadPromise, data=JSON.parse(await readFile(await download.path(),'utf8'));
 assert.equal(data.nickname,'合成玩家');assert.equal(data.title,'称号');
 assert.ok(data.art.plate && data.art.dan);
 assert.equal(data.taikoNo,id);assert.equal(data.complete,true);assert.equal(data.expectedCharts,1);
 assert.equal(data.songs[0].high_score,987654);assert.equal(data.songs[0].good_cnt,900);
 assert.equal(JSON.stringify(data).includes('synthetic-private-cookie'),false);
 assert.ok(calls.every(url=>url.startsWith('https://donderhiroba.jp/')));
 const width=await page.evaluate(()=>document.querySelector('#sakura-hiroba-export').getBoundingClientRect().right);
 assert.ok(width<=390);
 if(process.env.QA_EVIDENCE_DIR){await mkdir(process.env.QA_EVIDENCE_DIR,{recursive:true});await page.screenshot({path:process.env.QA_EVIDENCE_DIR+'/hiroba-export-mobile.png'});}
 await accountPublicationFixture(async(service,state)=>{
  const result=await service.importAccountSongs(1,data,'','1');
  assert.equal(result.updated,1);assert.equal(state.locks.size,0);
  const stored=await service.readUserdata(id);
  assert.equal(stored.songs[0].high_score,987654);
  assert.ok(stored.profile.gameCostume.hirobaPlate && stored.profile.gameCostume.hirobaDan);
 },{identity:id,source:'hiroba'});
}));

test('failed detail and changed card cannot enable downloads',async()=>{
 for(const action of ['malformed','switchCard'])await fixture(async f=>{
  f[action]();await f.panel.locator('[data-start]').click();
  await f.page.waitForFunction(()=>document.querySelector('#sakura-hiroba-export').shadowRoot.querySelector('[role=status]').textContent.includes('未生成'));
  assert.equal(await f.panel.locator('[data-download]').isDisabled(),true);
 });
});

test('one click transfers collected scores between real origins into the actual importer',async()=>accountPublicationFixture(async(service,state)=>{
 await fixture(async({page,panel})=>{
  await panel.locator('[data-start]').click();await panel.locator('[data-send]:enabled').waitFor();
  const opened=page.waitForEvent('popup');await panel.locator('[data-send]').click();const receiver=await opened;
  await receiver.getByText('成绩导入完成',{exact:true}).waitFor();
  await panel.getByText(/导入完成：新增 0，更新 1/).waitFor();
  assert.equal(state.locks.size,0);assert.equal((await service.readUserdata(id)).songs[0].high_score,987654);
  assert.ok(new URL(receiver.url()).searchParams.has('channel'));assert.equal(receiver.url().includes(id),false);
  if(process.env.QA_EVIDENCE_DIR)await receiver.screenshot({path:process.env.QA_EVIDENCE_DIR+'/hiroba-receive-mobile.png'});
 },(path,options)=>path.startsWith('/api/account/bindings')?{currentBinding:{id:1,taikoId:id,source:'hiroba'}}
   :service.importAccountSongs(1,options.body,'',options.headers['x-viewer-binding-id']));
},{identity:id,source:'hiroba'}));

test('receiver blocks mismatched bindings and returns failures without discarding JSON',async()=>{
 for(const failure of ['binding','server'])await fixture(async({page,panel})=>{
  await panel.locator('[data-start]').click();await panel.locator('[data-send]:enabled').waitFor();
  const opened=page.waitForEvent('popup');await panel.locator('[data-send]').click();const receiver=await opened;
  await receiver.getByText('导入未完成',{exact:true}).waitFor();
  await panel.getByText(/发送未完成/).waitFor();
  assert.equal(await panel.locator('[data-download]').isDisabled(),false);
  assert.equal(await panel.locator('[data-send]').isDisabled(),false);
 },(path)=>{
  if(path.startsWith('/api/account/bindings'))return{currentBinding:{id:1,taikoId:failure==='binding'?other:id,source:'hiroba'}};
  if(failure==='binding')throw Error('Unexpected import request');
  throw Error('Synthetic import failure');
 });
});

test('cancelled collection finishes before another run can begin',async()=>fixture(async({page,panel,slow})=>{
 slow();await panel.locator('[data-start]').click();await panel.locator('[data-cancel]').click();
 await page.waitForFunction(()=>document.querySelector('#sakura-hiroba-export').shadowRoot.querySelector('[role=status]').textContent.includes('已取消'));
 assert.equal(await panel.locator('[data-download]').isDisabled(),true);
 assert.equal(await panel.locator('[data-start]').isDisabled(),false);
}));

test('DOM parser rejects malformed scores and detects conflicting card identity',async()=>{
 const page=await browser.newPage();
 try{
  await page.addScriptTag({content:parserScript});
  const result=await page.evaluate(({detail,id,other,user})=>{
   const errors=[];
   for(const html of [detail.replace('987,654点','broken'),detail.replace('</html>',''),user])
    try{HirobaParser.detail(html,{song:1,level:4},id)}catch{errors.push(true)}
   return errors.length;
  },{detail,id,other,user:user(other)});
  assert.equal(result,3);
 }finally{await page.close();}
});

test('crown parsing handles responsive filenames and resolves unfamiliar linked list icons via details',async()=>{
 const page=await browser.newPage();
 try{
  await page.addScriptTag({content:parserScript});
  const result=await page.evaluate(({id,detail})=>{
   const sources=['crown_button_gold.png','crown_button_played_2_320.png','crown_large_donderfull_1280.webp'];
   const box=image=>`<div class="contentBox"><div class="songName">合成歌曲</div><div class="buttonList">${image}</div></div>`;
   const unknown='<a href="/score_detail.php?song_no=1&level=4"><img class="crown oni" src="crown_button_newstyle_640.png"></a>';
   const tasks=HirobaParser.list(box(unknown),1,[4,5],id);
   const parsed=HirobaParser.detail(detail.replace('crown_large_gold_640.png','crown_large_gold.png'),tasks[0],id);
   let diagnostic='';
   try{HirobaParser.list(box('<img class="crown oni" src="crown_button_newstyle_640.png">'),1,[4,5],id)}catch(error){diagnostic=error.message;}
   return {crowns:sources.map(src=>HirobaParser.crown(src)),tasks:tasks.length,score:parsed.high_score,
    unplayed:HirobaParser.list(box('<img class="crown" src="crown_button_none.png">'),1,[4,5],id).length,
    plainNone:HirobaParser.list(box('<img class="crown" src="crown_none_640.png">'),1,[4,5],id).length,
    excluded:HirobaParser.list(box('<img class="crown easy" src="crown_button_newstyle_640.png">'),1,[4,5],id).length,diagnostic};
  },{id,detail});
  assert.deepEqual(result.crowns,['gold','gold','dondaful']);assert.equal(result.tasks,1);assert.equal(result.score,987654);
  assert.equal(result.unplayed,0);assert.equal(result.plainNone,0);assert.equal(result.excluded,0);assert.match(result.diagnostic,/crown_button_newstyle_640\.png/);
 }finally{await page.close();}
});

test('Japanese mobile UI, locale switch and popup keep the same scores without exposing them in links', async () => {
 let imports = 0;
 await fixture(async ({page, panel}) => {
  await panel.getByRole('button', {name:'成績を読み込む'}).click();
  await panel.locator('[data-send]:enabled').waitFor();
  assert.match(await panel.locator('[data-label=guide]').getAttribute('href'), /\/ja\/docs\/hiroba-import$/);
  await panel.getByRole('button', {name:'パネルを閉じる'}).click();
  assert.equal(await panel.locator('[data-send]').isVisible(),false);
  assert.equal(await panel.locator('[data-fold]').getAttribute('aria-expanded'),'false');
  assert.ok((await panel.locator('section').boundingBox()).height < 72);
  await panel.getByRole('button', {name:'Hiroba の取り込みを開く'}).click();
  assert.ok(await panel.locator('[data-send]').isEnabled());
  await panel.getByRole('button', {name:'中文'}).click();
  await panel.getByText(/张谱面已读取/).waitFor();
  await panel.getByRole('button', {name:'日本語'}).click();
  if (process.env.QA_EVIDENCE_DIR) await page.screenshot({path:process.env.QA_EVIDENCE_DIR+'/hiroba-ja-'+(process.env.HIROBA_BROWSER_PROFILE || 'chromium')+'.png'});
  const opened = page.waitForEvent('popup');
  await panel.getByRole('button', {name:'送信して取り込む'}).click();
  const receiver = await opened;
  await receiver.getByText('成績をインポートしました',{exact:true}).waitFor();
  assert.equal(new URL(receiver.url()).pathname,'/ja/account/hiroba-import');
  assert.equal(receiver.url().includes(id),false);
  await panel.getByText(/取り込み完了。追加 1/).waitFor();
  assert.equal(imports, 1);
 }, (path, options) => {
  if (path.startsWith('/api/account/bindings')) return {currentBinding:{id:1,taikoId:id,source:'hiroba'}};
  assert.equal(options.body.taikoNo,id);
  imports++;
  return {created:1};
 }, 'ja-JP');
});

test('Japanese card mismatch prevents submission and keeps JSON downloadable', async () => {
 await fixture(async ({page, panel}) => {
  await panel.locator('[data-start]').click();
  await panel.locator('[data-send]:enabled').waitFor();
  const opened = page.waitForEvent('popup');
  await panel.locator('[data-send]').click();
  const receiver = await opened;
  await receiver.getByText(/太鼓番.*一致しません/).waitFor();
  await panel.getByText(/送信できませんでした.*一致しません/).waitFor();
  assert.equal(await panel.locator('[data-download]').isDisabled(),false);
 }, path => {
  assert.ok(path.startsWith('/api/account/bindings'));
  return {currentBinding:{id:1,taikoId:other,source:'hiroba'}};
 }, 'ja-JP');
});
