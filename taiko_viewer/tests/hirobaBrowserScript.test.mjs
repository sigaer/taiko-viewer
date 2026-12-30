import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { build } from 'esbuild';
import { accountPublicationFixture } from './fixtures/accountScorePublicationHarness.mjs';

const id='123456789012', other='999999999999';
const user=n=>`<!doctype html><html><body><div id="mydon_area"><div>称号</div><div><div>合成玩家</div></div><div class="detail"><p>太鼓番：${n}</p></div></div></body></html>`;
const list=genre=>`<!doctype html><html><body><div class="contentBox"><div class="songName">合成歌曲</div><div class="buttonList">${genre===1
  ? '<a href="/score_detail.php?song_no=1&level=4&genre=1"><img class="crown oni" src="/crown_button_gold_640.png"></a>'
  : '<img class="crown" src="/crown_button_none_640.png">'}</div></div></body></html>`;
const detail=`<!doctype html><html><body><div class="scoreDetailStatus"><img class="crown" src="/crown_large_gold_640.png"><img class="best_score_icon" src="/best_score_rank_6_640.png"></div><span class="high_score">987,654点</span><span class="good_cnt">900</span><span class="ok_cnt">2</span><span class="ng_cnt">0</span><span class="combo_cnt">899</span><span class="pound_cnt">20</span><span class="stage_cnt">5</span><span class="full_combo_cnt">2</span><div class="scoreDetailTable"><span class="section_crown"></span><span class="section_lavel"></span><span class="high_score">100点</span></div></body></html>`;
let browser, script, parserScript;
before(async()=>{
 browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 script=await readFile(new URL('../public/userscripts/hiroba-export.user.js',import.meta.url),'utf8');
 parserScript=(await build({entryPoints:[new URL('../lib/hiroba-export/parser.mjs',import.meta.url).pathname],bundle:true,format:'iife',globalName:'HirobaParser',write:false})).outputFiles[0].text;
});
after(async()=>{await browser?.close();});

async function fixture(fn) {
 const context=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true});
 const page=await context.newPage(), calls=[];
 let profileCalls=0, malformed=false, switchCard=false, slow=false;
 await page.addInitScript(()=>{
  const RealDate=Date;
  window.Date=class extends RealDate {constructor(...args){super(...(args.length?args:['2026-10-11T01:00:00.000Z']))}static now(){return new RealDate('2026-10-11T01:00:00.000Z').getTime()}};
 });
 await context.addCookies([{name:'synthetic-cookie',value:'synthetic-private-cookie',domain:'donderhiroba.jp',path:'/'}]);
 await context.route('**/*',async route=>{
  const url=new URL(route.request().url());calls.push(url.origin+url.pathname);
  if(url.origin!=='https://donderhiroba.jp')return route.abort();
  if(slow)await new Promise(resolve=>setTimeout(resolve,1000));
  let body;
  if(url.pathname==='/mypage_top.php')body=user(switchCard && ++profileCalls>1 ? other : id);
  else if(url.pathname==='/score_list.php')body=list(Number(url.searchParams.get('genre')));
  else if(url.pathname==='/score_detail.php')body=malformed?'<html><body>Login required</body></html>':detail;
  else return route.abort();
  await route.fulfill({status:200,contentType:'text/html; charset=utf-8',body});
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
  assert.equal((await service.readUserdata(id)).songs[0].high_score,987654);
 },{identity:id,source:'hiroba'});
}));

test('failed detail and changed card cannot enable downloads',async()=>{
 for(const action of ['malformed','switchCard'])await fixture(async f=>{
  f[action]();await f.panel.locator('[data-start]').click();
  await f.page.waitForFunction(()=>document.querySelector('#sakura-hiroba-export').shadowRoot.querySelector('[role=status]').textContent.includes('未生成'));
  assert.equal(await f.panel.locator('[data-download]').isDisabled(),true);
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
