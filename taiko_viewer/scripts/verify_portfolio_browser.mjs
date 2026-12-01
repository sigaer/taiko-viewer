// Actual Viewer SFCs + real H3 portfolio handlers, over transferred synthetic Bot data.
// No production SQL, runtime config, Bot source or live Bot service is accessed.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, writeFile, readdir, readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, createRouter, toNodeListener, getCookie, createError, readBody, getQuery, defineEventHandler } from 'h3';
import { createServer as createViteServer } from 'vite';
import vue from '@vitejs/plugin-vue';
import { chromium } from 'playwright-core';
import { createPortfolioService } from '../server/services/recommendation-portfolio/service.ts';
import { portfolioHandler } from '../server/services/recommendation-portfolio/http.ts';
import { portfolioFixture } from '../tests/fixtures/portfolio.mjs';
import { fixtureOverview, fixtureRecent, fixtureGoal } from './rework/today-fixtures.ts';

assert.ok(process.env.QA_RUN_ID, 'Use scripts/memory/run_qa.sh');
const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = process.env.QA_EVIDENCE_DIR, scratch = resolve(process.env.QA_RUN_TMPDIR, 'portfolio-browser');
await mkdir(scratch, { recursive: true });
const c = portfolioFixture(); c.binding.id = 1;
const read = createPortfolioService(c.deps), path = '/api/account/recommendation/portfolio';
const api = createApp(), router = createRouter(), mutations = [], ordinaryCalls = [];
const requireUser = async event => {
  if (getCookie(event, 'portfolio-qa-session') !== 'synthetic-only') throw createError({ statusCode: 401 });
  return { id: 1 };
};
router.get(path, portfolioHandler({ requireUser, read }));
router.get(path + '/:batchId/actions/:actionId', portfolioHandler({ requireUser, read }, true));
const overview = fixtureOverview({ goal: 'active', plan: 3 }), recent = fixtureRecent('new');
router.post('/api/account/growth/goal', defineEventHandler(async event => {
  await requireUser(event); const body = await readBody(event); mutations.push(body);
  return { profileId: '1', activeGoal: fixtureGoal(body.goalType, { songId: body.songId, difficultyType: body.difficultyType }) };
}));
router.get('/api/account/recommendation/tool', defineEventHandler(async event => {
  const query = getQuery(event); ordinaryCalls.push(query);
  return { model: 'v1', basis: String(query.dim || 'overall'), profileId: '1', scoreRevision: 'example', generatedAt: '2026-12-01T00:00:00Z', image: null,
    items: Array.from({ length: Math.min(Number(query.n) || 3, 16) }, (_, index) => ({
      songId: index + 1, title: 'V1 示例歌曲 ' + (index + 1), level: 4, starLevel: 9, isUnplayed: false,
      candidateIndicator: 8.5, referenceIndicator: 8, deviationRatio: 0.06, inStrictRange: true,
      recommendationToken: '', canCreateGoal: false
    })) };
}));
router.get('/api/account/recommendation/target', defineEventHandler(() => ({ profileId: '1', isEnough: true, items: [] })));
const feedback = process.env.TAIKO_FEEDBACK_TEST_SOCKET ? await (await import('../tests/fixtures/feedbackBrowser.mjs')).browserFeedback({router,path,requireUser,c,read}) : null;
api.use(router);
const apiServer = createServer(toNodeListener(api));
let vite, browser, context, page, browserPid;
const report = { qa: process.env.QA_RUN_ID, kind: 'real Viewer SFCs and H3; transferred Bot examples; isolated synthetic account',
  checks: [], screenshots: [], moduleOrder: ['pb', 'flag', 'specialist', 'crown'], errors: [] };
const timeout = setTimeout(() => { void browser?.close(); apiServer.closeAllConnections(); void vite?.close(); }, 180_000);

try {
  apiServer.listen(0, '127.0.0.1'); await once(apiServer, 'listening');
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const components = [];
  async function discover(dir, prefix = '') {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) await discover(resolve(dir, entry.name), prefix + entry.name[0].toUpperCase() + entry.name.slice(1));
      else if (entry.name.endsWith('.vue')) components.push([prefix + entry.name.slice(0, -4), resolve(dir, entry.name)]);
    }
  }
  await discover(resolve(web, 'components'));
  await writeFile(resolve(scratch, 'index.html'), '<!doctype html><html class="viewer-rework ds-preview" lang="zh"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="app"></div><script type="module" src="/main.js"></script></body></html>');
  const messages = JSON.parse(await readFile(resolve(web, 'locales/zh.json'), 'utf8'));
  const ja = JSON.parse(await readFile(resolve(web, 'locales/ja.json'), 'utf8'));
  const fixture = { overview, recent };
  const source = `
import * as Vue from 'vue';
import {createRouter,createWebHistory,RouterLink,RouterView} from 'vue-router';
import {createI18n} from 'vue-i18n';
import {ofetch} from 'ofetch';
import {useRecommendationTool} from '/@fs/${web}/composables/useRecommendationTool.ts';
import Home from '/@fs/${web}/components/home/PlayerGrowthSurface.vue';
import Tools from '/@fs/${web}/pages/tools/recommend.vue';
${['tokens.css','ds/fonts.css','ds/tokens.css','ds/base.css','ds/rework.css'].map(p => `import '/@fs/${web}/assets/css/${p}';`).join('\n')}
const messages=${JSON.stringify(messages)}, ja=${JSON.stringify(ja)}, fixture=${JSON.stringify(fixture)};
const states=new Map(),nuxt={},binding=Vue.ref({id:1,taikoId:'7',source:'wahlap'}),locale=Vue.ref('zh');
const state=(key,init)=>{if(!states.has(key))states.set(key,Vue.ref(init?.()));return states.get(key)};
state('account-user',()=>({id:1,username:'示例玩家'}));
const t=(key,params={})=>{const value=key.split('.').reduce((value,k)=>value?.[k],locale.value==="ja"?ja:messages);return (typeof value==='string'?value:key).replace(/\\{(\\w+)\\}/g,(_,name)=>String(params[name]??name))};
const api=(request,options={})=>ofetch(request,{...options,retry:0,credentials:'include'});
const props=Vue.reactive({overview:fixture.overview,recent:fixture.recent,displayName:'示例玩家',avatarUrl:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44"><rect width="44" height="44" rx="22" fill="#d23a22"/><text x="22" y="29" text-anchor="middle" fill="white" font-size="21">示</text></svg>'),identity:'1:1:true',canExternalSync:false,
  refreshGrowth:async()=>true,refreshRecent:async()=>true,acknowledgeRecent:async()=>{}});
const router=createRouter({history:createWebHistory(),routes:[{path:'/',component:{render:()=>Vue.h(Home,props)}},{path:'/tools/recommend',component:Tools}]});
Object.assign(window,Vue,{useState:state,useNuxtApp:()=>nuxt,useHomeState:()=>({currentBinding:binding}),
  useViewerApiFetch:()=>api,$fetch:api,useI18n:()=>({t,locale}),useLocalePath:()=>value=>value,
  useAccountState:()=>({accountUser:state('account-user'),fetchCurrentUser:async()=>{}}),
  definePageMeta:()=>{},useViewerSeo:()=>{},useRoute:()=>router.currentRoute.value,useRuntimeConfig:()=>({public:{}}),useRecommendationTool});
const app=Vue.createApp({render:()=>Vue.h('main',{class:'qa-layout'},Vue.h(RouterView,null,{default:({Component})=>Vue.h(Vue.KeepAlive,null,{default:()=>Vue.h(Vue.Suspense,null,{default:()=>Vue.h(Component)})})}))});
app.component('NuxtLink',RouterLink);
${components.map(([name, p]) => `app.component(${JSON.stringify(name)},Vue.defineAsyncComponent(()=>import(${JSON.stringify('/@fs/' + p)})));`).join('\n')}
app.use(router);app.use(createI18n({legacy:false,locale:'zh',messages:{zh:messages}}));app.mount('#app');
window.portfolioQa={states,props,binding,router,locale};
`;
  await writeFile(resolve(scratch, 'main.js'), source);
  await writeFile(resolve(scratch, 'style.css'), 'body{margin:0;background:var(--bg);color:var(--ink)}.qa-layout{max-width:1380px;margin:auto;padding:28px;min-width:0}*{box-sizing:border-box}@media(max-width:767px){.qa-layout{padding:16px}}');
  // Keep the fixture shell minimal; application styles/components are the actual repository files.
  await writeFile(resolve(scratch, 'main.js'), source + '\nimport "./style.css";');
  vite = await createViteServer({ configFile: false, root: scratch, publicDir: resolve(web, 'public'), cacheDir: resolve(scratch, 'vite-cache'), plugins: [vue()],
    resolve: { alias: { '~': web, vue: resolve(web, 'node_modules/vue/dist/vue.runtime.esm-bundler.js'),
      'vue-router': resolve(web, 'node_modules/vue-router/dist/vue-router.mjs'), 'vue-i18n': resolve(web, 'node_modules/vue-i18n/dist/vue-i18n.esm-bundler.js'), ofetch: resolve(web, 'node_modules/ofetch/dist/index.mjs') } },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [scratch, web, resolve(web, 'node_modules'), '/var/tmp/viewer-v2-evidence/workspace/taiko-forum'] },
      proxy: { '/api': { target: apiBase } } }, logLevel: 'error' });
  await vite.listen();
  const base = `http://127.0.0.1:${vite.httpServer.address().port}`;
  browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'], headless: true });
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await context.addCookies([{ name: 'portfolio-qa-session', value: 'synthetic-only', url: base }]);
  await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  page = await context.newPage(); page.setDefaultTimeout(15000);
  page.on('pageerror', error => report.errors.push(error.message.slice(0, 250)));
  const expected = Object.values(c.snapshot.modules).flat();
  async function compareAll(label) {
    await page.locator('.recommendation-portfolio[data-portfolio-state="ready"] .portfolio-item').nth(15).waitFor();
    const actual = await page.locator('.portfolio-item').evaluateAll(nodes => nodes.map(node => ({
      actionId: node.dataset.actionId, songId: Number(node.dataset.songId), course: Number(node.dataset.course),
      title: node.querySelector('.portfolio-row__title').textContent, goal: node.querySelector('.portfolio-row__goal').title,
      stars: Number(node.querySelector('.num').textContent.replace('★',''))
    })));
    assert.deepEqual(actual, expected.map(card => ({ actionId: card.actionId, songId: Number(card.chartId.split(':')[1]),
      course: Number(card.chartId.split(':')[3]), title: card.title, goal: card.goal, stars: card.stars })));
    assert.deepEqual(await page.locator('.portfolio-module').evaluateAll(nodes => nodes.map(node => node.dataset.module)), report.moduleOrder);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal overflow');
    assert.ok(await page.locator('[data-module="pb"] .portfolio-row__goal').evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth + 1)), 'PB target digits remain visible');
    report.checks.push({ label, sixteenExact: true });
    return actual;
  }
  async function shot(name) { await page.screenshot({ path: resolve(out, name), fullPage: true }); report.screenshots.push(name); }
  await page.goto(base, { waitUntil: 'networkidle' });
  await compareAll('home desktop');
  assert.equal(await page.locator('.growth-goal').count(), 1);
  assert.equal(await page.locator('.growth-progress').count(), 1);
  assert.equal(await page.locator('.recent-growth').count(), 1);
  await shot('portfolio-home-desktop.png');
  assert.equal(c.calls.some(call => call.action), false, 'home never fetches detailed evidence');
  assert.equal(mutations.length, 0, 'portfolio never creates a PlayerGoal');
  await page.locator('.growth-goal-picker-entry').click();
  const dialog = page.locator('dialog[open]'); await dialog.waitFor();
  await dialog.locator('.tgp-option').first().click();
  await dialog.locator('input[value="score-pb"]').check();
  await dialog.getByRole('button', { name: messages.home.goal.confirm, exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(mutations.length, 1, 'only the separate GoalPicker creates a goal');
  await page.setViewportSize({ width: 390, height: 844 });
  await compareAll('home mobile'); await shot('portfolio-home-mobile.png');
  let nextCurrent = page.waitForResponse(response => new URL(response.url()).pathname === path && response.request().method() === 'GET');
  await page.locator('.portfolio-more').click();
  await nextCurrent;
  await page.locator('.growth-surface').waitFor({ state: 'hidden' });
  await compareAll('tool mobile');
  assert.equal(await page.locator('.rw-seg button[aria-pressed="true"]').first().innerText(), '组合推荐');
  await shot('portfolio-tools-mobile.png');
  await page.evaluate(() => document.documentElement.dataset.theme = 'dark');
  await compareAll('tool mobile dark'); await shot('portfolio-tools-mobile-dark.png');
  await page.evaluate(() => document.documentElement.dataset.theme = 'light');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await compareAll('tool desktop');
  for (const module of report.moduleOrder) {
    const row = page.locator('[data-module="' + module + '"] .portfolio-item').first();
    await row.locator('.portfolio-row__expand').click();
    await row.locator('.portfolio-detail').waitFor();
    assert.equal(await row.locator('details[open]').count(), 0, 'reason is initially collapsed');
    const factKey = { pb: 'personalResidual', flag: 'peakLoad', specialist: 'noteCount', crown: 'attained' }[module];
    const fact = row.locator('[data-fact="' + factKey + '"]');
    assert.equal(await fact.locator('dt').innerText(), messages.portfolio.facts[factKey]);
    await page.evaluate(() => { window.portfolioQa.locale.value = 'ja'; });
    await fact.getByText(ja.portfolio.facts[factKey], { exact: true }).waitFor();
    await page.evaluate(() => { window.portfolioQa.locale.value = 'zh'; });
    if (module === 'specialist') await row.locator('[data-fact="prerequisite"]').getByText(messages.portfolio.availability.missing).waitFor();
    await row.locator('summary').focus();
    await page.keyboard.press('Enter');
    await row.locator('details[open]').waitFor();
    const filename = 'portfolio-detail-' + module + '-desktop.png';
    await row.screenshot({path: resolve(out, filename)});
    report.screenshots.push(filename);
    if (module === 'pb') {
      if (feedback) {
        const form=row.locator('.feedback-form');
        await form.getByLabel(messages.feedback.fit).selectOption('ADJUST');
        await form.getByLabel(messages.feedback.TARGET_TOO_HIGH).check();
        await form.getByRole('button',{name:messages.feedback.saveFeedback}).click();
        await form.getByRole('status').getByText(messages.feedback.saved).waitFor();
        assert.equal(await form.getByLabel(messages.feedback.attempt).inputValue(),'UNREPORTED');
        await form.getByLabel(messages.feedback.attempt).selectOption('TRIED');
        const saved=page.waitForResponse(r=>r.request().method()==='PUT' && r.url().endsWith('/attempt') && r.ok());
        await form.getByRole('button',{name:messages.feedback.saveAttempt}).click();
        await saved;
        await form.screenshot({path:resolve(out,'feedback-form.png')});
        report.checks.push({label:'independent evaluation, reasons and attempt persisted in isolated MySQL',pass:true});
      }
      const provider = c.deps.provider;
      c.deps.provider = async (...args) => {
        const value = await provider(...args);
        if (args[1]) value.facts.cohort = {source:'rating_weighted_pb',status:'insufficient_sample',value:null};
        return value;
      };
      await row.locator('.portfolio-row__expand').click();
      await row.locator('.portfolio-row__expand').click();
      const cohort = row.locator('[data-fact="cohort"]');
      await cohort.getByText(messages.portfolio.availability.insufficient_sample).waitFor();
      assert.equal(await cohort.getByText(/Q25/).count(),0);
      c.deps.provider = provider;
    }
  }
  await shot('portfolio-tools-desktop.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-module="pb"] .portfolio-row__expand').first().click();
  await page.locator('[data-module="pb"] .portfolio-detail').waitFor();
  await shot('portfolio-detail-pb-mobile.png');
  await page.setViewportSize({ width: 1440, height: 1000 });
  const numeric = await read(1);
  await writeFile(resolve(out, 'portfolio-sixteen-comparison.json'), JSON.stringify(expected.map((raw, index) => {
    const card = Object.values(numeric.modules).flat()[index];
    for (const field of ['actionId', 'chartId', 'module', 'goal', 'currentScore', 'target', 'challenge', 'scoreGap']) assert.equal(card[field], raw[field]);
    return { position: index + 1, module: raw.module, actionId: raw.actionId, chartId: raw.chartId, songId: card.songId,
      course: card.course, goal: card.goal, currentScore: card.currentScore, target: card.target,
      challenge: card.challenge, scoreGap: card.scoreGap, exact: true };
  }), null, 2));
  c.publication.commitId = 'c'.repeat(32);
  await page.getByRole('button', { name: '重新读取', exact: true }).click();
  await page.locator('[data-portfolio-state="waiting"]').waitFor();
  assert.equal(await page.locator('.portfolio-item').count(), 0);
  await shot('portfolio-publication-waiting.png');
  c.publication.commitId = 'a'.repeat(32);
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await compareAll('new read after wait');
  await page.getByRole('button', { name: messages.rework.recommendTool.ordinary, exact: true }).click();
  await page.locator('input[type="number"]').fill('3');
  for (const dimension of ['', '大歌力', '体力', '高速处理', '精度力', '节奏处理', '复合处理']) {
    await page.locator('.rw-form select').selectOption(dimension);
    await page.getByRole('button', { name: messages.rework.recommendTool.submit, exact: true }).click();
    await page.locator('[data-testid="ordinary-list"] .rr').nth(2).waitFor();
    assert.equal(ordinaryCalls.at(-1).dim, dimension);
  }
  await page.getByRole('button', { name: messages.rework.recommendTool.target, exact: true }).click();
  await page.getByRole('button', { name: messages.rework.recommendTool.runTarget, exact: true }).click();
  await page.getByText(messages.rework.recommendTool.empty, { exact: true }).waitFor();
  assert.equal(ordinaryCalls.length, 7);
  report.checks.push({ label: 'ordinary + all six dimensions + target tools retained', pass: true });
  nextCurrent = page.waitForResponse(response => new URL(response.url()).pathname === path && response.request().method() === 'GET');
  await page.evaluate(() => window.portfolioQa.router.push('/'));
  await nextCurrent;
  await page.locator('.growth-surface').waitFor();
  await compareAll('cached home rereads the same batch');
  nextCurrent = page.waitForResponse(response => new URL(response.url()).pathname === path && response.request().method() === 'GET');
  await page.locator('.portfolio-more').click();
  await nextCurrent;
  await page.locator('.growth-surface').waitFor({ state: 'hidden' });
  await compareAll('cached tool returns to portfolio mode');
  assert.equal(await page.locator('.rw-seg button[aria-pressed="true"]').first().innerText(), '组合推荐');
  report.checks.push({ label: 'GoalPicker, active Goal, Daily Progress and Recent Growth', pass: true, explicitGoalMutations: mutations.length });
  if (feedback) {
    const card=c.snapshot.modules.pb[0];
    Object.assign(feedback.pub,{id:'f'.repeat(32),sequence:25,observedAt:'2026-12-01T06:00:00Z'});
    feedback.pub.records.set(card.chartId,{song_no:1,level:4,high_score:925000});
    await page.getByRole('button',{name:messages.feedback.history}).click();
    await page.getByText(messages.feedback.CHALLENGE_REACHED,{exact:false}).waitFor();
    await page.getByRole('button',{name:messages.feedback.edit}).click();
    assert.equal(await page.getByLabel(messages.feedback.fit).inputValue(),'ADJUST');
    assert.equal(await page.getByLabel(messages.feedback.attempt).inputValue(),'TRIED');
    const download=page.waitForEvent('download');
    await page.getByRole('button',{name:messages.feedback.export}).click();
    assert.equal((await download).suggestedFilename(),'RecommendationFeedbackReview-v1.json');
    assert.equal(mutations.length,1);
    report.checks.push({label:'review, historical edit and aggregate-only download',pass:true});
  }
  assert.deepEqual(report.errors, []);
  report.upstreamReads = c.calls.length; report.upstreamDetailReads = c.calls.filter(call => call.action).length;
  report.botMutations = 0;
  report.status = 'PASS';
} catch (error) {
  report.status = 'FAIL'; report.failure = String(error?.message || error).slice(0, 500);
  report.layout = await page?.evaluate(() => ['.recommendation-portfolio', '.portfolio-grid', '.portfolio-module', '.portfolio-item'].map(selector => {
    const node = document.querySelector(selector); if (!node) return { selector, missing: true };
    const style = getComputedStyle(node);
    return { selector, rect: node.getBoundingClientRect().toJSON(), display: style.display, visibility: style.visibility,
      overflow: style.overflow, width: style.width, height: style.height, containerType: style.containerType,
      ancestors: [...(function* () { for (let parent = node.parentElement; parent; parent = parent.parentElement) yield parent; })()].map(parent => ({ tag: parent.tagName, cls: parent.className, display: getComputedStyle(parent).display })) };
  })).catch(() => undefined);
  await page?.screenshot({ path: resolve(out, 'portfolio-failure.png'), fullPage: true }).catch(() => undefined);
  throw error;
} finally {
  clearTimeout(timeout);
  await feedback?.db.end();
  await page?.close(); await context?.close(); await browser?.close();
  const port = vite?.httpServer?.address()?.port;
  await vite?.close(); apiServer.closeAllConnections(); await new Promise(resolve => apiServer.close(resolve));
  if (port) { await assert.rejects(fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(500) })); report.listenerStopped = true; }
  await writeFile(resolve(out, 'portfolio-browser-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ status: report.status, checks: report.checks.length, screenshots: report.screenshots, errors: report.errors, failure: report.failure }));
}
