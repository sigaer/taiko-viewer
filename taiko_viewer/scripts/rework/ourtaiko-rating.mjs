// Run against the local production build. All account writes use browser fixtures.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium, firefox, webkit } from 'playwright-core';
import { openContext } from './account-scenarios.mjs';

async function scenario(browser, base, width, lang, theme, kind) {
  const {context,page,faults,warnings} = await openContext(browser,{base,width,theme,lang});
  const {rework:{account:{tournament:copy}}} = JSON.parse(await readFile(new URL('../../locales/'+lang+'.json',import.meta.url)));
  const path = (lang==='ja'?'/ja':'')+'/account/ourtaiko/';
  let linked=kind==='rating', enabled=false, version=0, posts=0;
  const state=()=>({enabled,linked,revision:String(version).padStart(64,'0')});
  const screen=async name=>{
    const overflow = await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth ? [] :
      [...document.querySelectorAll('main *')].filter(n=>n.getBoundingClientRect().right>window.innerWidth)
        .map(n=>[n.className.toString(), n.offsetWidth, n.scrollWidth]).slice(-12));
    if(process.env.QA_EVIDENCE_DIR) await page.screenshot({path:process.env.QA_EVIDENCE_DIR+'/'+lang+width+'-'+name+'.png',fullPage:true});
    assert.deepEqual(overflow,[]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  };
  try {
    page.setDefaultTimeout(10000);
    page.setDefaultNavigationTimeout(15000);
    // Keep all network traffic in this context's route handlers, including on WebKit.
    await page.addInitScript(() => { delete Navigator.prototype.serviceWorker; });
    await page.route('**/api/account/ourtaiko/rating-consent',route=>{
      if(route.request().method()==='POST'){
        assert.deepEqual(route.request().postDataJSON(),{enabled:!enabled,revision:state().revision});
        version++;posts++;enabled=!enabled;
      }
      return route.fulfill({json:state()});
    });
    await page.route('**/api/account/oidc/bindings',route=>route.fulfill({json:{providers:[
      {id:'another',label:'Other Provider'},{id:'ourtaiko',label:'OurTaiko',linked,remoteLinkEnabled:true}
    ]}}));
    await page.goto(base+path+kind);
    assert.equal(new URL(page.url()).searchParams.get('redirect'),path+kind);
    await page.waitForFunction(()=>Boolean(document.querySelector('#__nuxt')?.__vue_app__));
    await page.fill('#login-identifier','selfcheck-account');
    await page.fill('#login-password',randomBytes(16).toString('hex'));
    await page.click('.auth-form button[type=submit]');
    await page.waitForURL(base+path+kind);
    if(!linked){
      await page.locator('.oidc-provider button').waitFor();
      assert.equal(await page.locator('.oidc-provider').count(),1);
      await screen('link');
      await page.getByText(copy.manage,{exact:true}).click();
      await page.getByRole('link',{name:copy.linkTitle}).waitFor();
      assert.equal(await page.locator('.actions button').count(),0);
      await screen('unlinked');
    } else {
      await page.getByRole('button',{name:copy.allow}).waitFor();
      await page.getByText(copy.retentionText,{exact:true}).waitFor();
      await screen('consent');
      await page.getByRole('button',{name:copy.allow}).click();
      await page.getByText(copy.granted,{exact:true}).waitFor();
      await screen('enabled');
      await page.getByRole('button',{name:copy.revoke}).click();
      await page.getByText(copy.revoked,{exact:true}).waitFor();
      assert.equal(posts,2);
      assert.equal(enabled,false);
    }
    // WebKit can defer a notification while the login form is replaced.
    // A recurring loop, final overflow or any other page error still fails QA.
    const deferred='pageerror: ResizeObserver loop completed with undelivered notifications.';
    if(browser.browserType().name()==='webkit' && faults[0]===deferred) {
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),true);
      assert.deepEqual(faults,[deferred]);
      console.log('WebKit deferred one layout notification during navigation');
    } else assert.deepEqual(faults,[]);
    assert.deepEqual(warnings,[]);
    console.log(browser.browserType().name(),width,theme,lang,kind,'OK');
  } catch(error) {
    console.error('Page',new URL(page.url()).pathname, faults, warnings, (await page.locator('main').innerText().catch(()=>'' )).slice(0,400));
    throw error;
  } finally {await context.close();}
}

const listener=createServer().listen(0,'127.0.0.1');
await once(listener,'listening');
const port=listener.address().port;
await new Promise(resolve=>listener.close(resolve));
const base='http://127.0.0.1:'+port;
const server=spawn(process.execPath,[fileURLToPath(new URL('../../.output/server/index.mjs',import.meta.url))],{
  env:{PATH:process.env.PATH,NITRO_HOST:'127.0.0.1',NITRO_PORT:String(port),NODE_ENV:'production'},
  stdio:['ignore','ignore','inherit']
});
const done=once(server,'exit');
try {
  for(let i=0;i<100;i++){
    if(await fetch(base+'/api/account/auth/me').then(r=>r.ok).catch(()=>false))break;
    await wait(100);
  }
  for(const [engine,zhWidth,jaWidth] of [[chromium,1280,320],[webkit,375,1024],[firefox,768,390]]){
    const browser=await engine.launch({
      headless:true, executablePath:engine===webkit?process.env.QA_WEBKIT_EXECUTABLE:undefined,
    });
    try {
      for(const kind of ['rating','link']) {
        await scenario(browser,base,zhWidth,'zh','light',kind);
        await scenario(browser,base,jaWidth,'ja','dark',kind);
      }
    } finally {await browser.close();}
  }
} finally {server.kill('SIGTERM');await done;}
