import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { parse, compileScript } from '@vue/compiler-sfc';
import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';

test('real import dialog renders mobile preview, blocks card mismatch and reports preserved locks',async()=>{
 const root=fileURLToPath(new URL('../',import.meta.url));
 const {descriptor}=parse(await readFile(new URL('../components/account/AccountScoreImportDialog.vue',import.meta.url),'utf8'));
 const component=compileScript(descriptor,{id:'browser-import-test',inlineTemplate:true}).content;
 const entry=`import {createApp,ref,h} from 'vue';import ElementPlus from 'element-plus';import Dialog from 'dialog-fixture';
 window.useI18n=()=>({locale:ref('zh')});window.calls=[];window.messages=[];
 window.useViewerApiFetch=()=>async(path,options)=>{window.calls.push({path,options});return {created:0,updated:0,unchanged:0,locked:1}};
 window.useAccountRequestGuard=()=>({capture:()=>1,current:()=>true,invalidate:()=>{}});
 createApp({setup(){const open=ref(true);return()=>h(Dialog,{modelValue:open.value,bindingId:1,taikoId:'123456789012',bindingSource:'hiroba','onUpdate:modelValue':v=>{open.value=v}})}}).use(ElementPlus).mount('#app');`;
 const bundle=(await build({absWorkingDir:root,stdin:{contents:entry,resolveDir:root},bundle:true,format:'iife',write:false,
  alias:{'~':root},plugins:[{name:'dialog-fixture',setup(b){b.onResolve({filter:/^dialog-fixture$/},()=>({path:'component',namespace:'dialog'}));b.onLoad({filter:/.*/,namespace:'dialog'},()=>({contents:component,loader:'ts',resolveDir:root}));}}]})).outputFiles[0].text;
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.route('**/*',route=>route.abort());
  await page.setContent('<!doctype html><meta charset="utf-8"><div id="app"></div>');
  const css=await readFile(new URL('../node_modules/element-plus/dist/index.css',import.meta.url),'utf8');
  const tokens=await readFile(new URL('../assets/css/tokens.css',import.meta.url),'utf8');
  await page.addStyleTag({content:css+'\n'+tokens+'\n'+descriptor.styles.map(s=>s.content).join('\n')});
  await page.addScriptTag({content:bundle});
  const dialog=page.getByRole('dialog');await dialog.waitFor();
  const file={format:'sakura-hiroba-scores',version:1,taikoNo:'999999999999',exportedAt:new Date().toISOString(),complete:true,
   scope:{genres:[1,2,3,4,5,6,7,8],levels:[4,5]},expectedCharts:1,songs:[{song_no:1,level:4,high_score:900000}]};
  await page.locator('#score-import-json').fill(JSON.stringify(file));
  await page.getByRole('alert').filter({hasText:'不一致'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'开始导入',exact:true}).isDisabled(),true);
  assert.deepEqual(await page.evaluate(()=>window.calls),[]);
  file.taikoNo='123456789012';
  await page.locator('input[type=file]').setInputFiles({name:'hiroba.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(file))});
  await dialog.getByText('Hiroba · 123456789012',{exact:true}).waitFor();
  await page.getByText('合并最佳成绩与累计次数，保留已锁定谱面，导入后不新增锁定。',{exact:true}).waitFor();
  const box=await dialog.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=391);
  if(process.env.QA_EVIDENCE_DIR)await page.screenshot({path:process.env.QA_EVIDENCE_DIR+'/hiroba-import-dialog-mobile.png'});
  await page.getByRole('button',{name:'开始导入',exact:true}).click();
  await page.getByText(/保留锁定 1/).waitFor();
  const calls=await page.evaluate(()=>window.calls);
  assert.equal(calls[0].options.headers['x-viewer-binding-id'],'1');
  assert.equal(calls[0].options.body.taikoNo,'123456789012');
 }finally{await browser.close();}
});
