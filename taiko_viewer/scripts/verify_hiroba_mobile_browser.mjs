// Read public Viewer assets; intercept every account API, including login and
// writes. Real import services publish synthetic scores only inside the QA root.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { hirobaBrowserProfile, hirobaBrowserProfiles } from '../tests/fixtures/hirobaBrowserProfiles.mjs';
import { accountPublicationFixture } from '../tests/fixtures/accountScorePublicationHarness.mjs';
import { assertQaEvidencePath } from '../tests/fixtures/qaPaths.mjs';

const viewer = 'https://viewer.sakura-bot.cn', hiroba = 'https://donderhiroba.jp', id = '123456789012';
const selected = process.argv.slice(2).find(value => !value.startsWith('--')) || 'all';
const profiles = selected === 'all' ? Object.keys(hirobaBrowserProfiles) : [selected];
const checkGuide = process.argv.includes('--guide');
const japanese = process.argv.includes('--ja');
const prefix = japanese ? '/ja' : '';
const language = japanese ? 'ja-JP' : 'zh-CN';
const script = await readFile(process.env.HIROBA_USERSCRIPT_PATH || new URL('../public/userscripts/hiroba-export.user.js', import.meta.url), 'utf8');
const user = { id: 1900000001, username: 'hiroba-mobile-qa', email: 'synthetic@example.invalid', emailVerified: true,
  avatarUrl: '', createdAt: '2026-01-01T00:00:00Z', annualSummaryAccess: false };
const binding = { id: 1, taikoId: id, isCurrent: true, verifiedTitle: null, source: 'hiroba', displayName: '合成验收账号', isManual: false, canExternalSync: true };
const evidence = name => assertQaEvidencePath(resolve(process.env.QA_EVIDENCE_DIR, japanese ? 'ja-' + name : name));
await mkdir(process.env.QA_EVIDENCE_DIR, { recursive: true });

for (const name of profiles) {
  const profile = hirobaBrowserProfile(name);
  await accountPublicationFixture(async (service, state) => {
    const browser = await profile.engine.launch({ headless: true, ...profile.launch });
    const errors = [], layoutNotifications = [];
    let authenticated = false, imports = 0, logins = 0;
    try {
      const context = await browser.newContext({ ...profile.context, locale: language, serviceWorkers: 'block' });
      await context.addInitScript(() => {
        const D = Date;
        window.Date = class extends D {
          constructor(...args) { super(...(args.length ? args : ['2026-10-11T01:00:00.000Z'])); }
          static now() { return new D('2026-10-11T01:00:00.000Z').getTime(); }
        };
      });
      context.on('page', page => page.on('pageerror', error => {
        // Keep this browser-generated deferred-layout notification visible in
        // evidence; all other exceptions still fail the check below.
        if (error.message === 'ResizeObserver loop completed with undelivered notifications.') layoutNotifications.push(error.message);
        else errors.push(error.message);
      }));
      await context.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin === hiroba) {
          let body;
          if (url.pathname === '/mypage_top.php') body = `<div id="mydon_area"><div>称号</div><div>合成玩家</div><div class="detail">太鼓番：${id}</div></div>`;
          else if (url.pathname === '/score_list.php') body = `<div class="contentBox"><div class="songName">合成歌曲</div><div class="buttonList">${url.searchParams.get('genre') === '1'
            ? '<a href="/score_detail.php?song_no=1&level=4"><img class="crown oni" src="crown_button_future_320.png"></a>'
            : '<img class="crown" src="crown_button_none.png">'}</div></div>`;
          else if (url.pathname === '/score_detail.php') body = '<div class="scoreDetailStatus"><img class="crown" src="crown_large_gold.png"></div><div class="high_score">987654点</div>';
          else return route.abort();
          return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body>${body}</body></html>` });
        }
        if (url.origin !== viewer) return route.abort();
        if (url.pathname.startsWith('/api/account/')) {
          let body = {};
          if (request.method() !== 'GET') {
            if (url.pathname === '/api/account/auth/login') {
              assert.equal(request.postDataJSON().identifier, user.username);
              logins++; authenticated = true; body = { user };
            } else {
              assert.equal(url.pathname, '/api/account/songs/import'); assert.equal(authenticated, true);
              imports++; body = await service.importAccountSongs(1, request.postDataJSON(), '', request.headers()['x-viewer-binding-id']);
            }
          } else if (url.pathname === '/api/account/auth/me') body = { authenticated, user: authenticated ? user : null };
          else if (url.pathname === '/api/account/bindings') body = { bindings: [binding], currentBinding: binding };
          else if (url.pathname === '/api/account/songs') body = { currentBinding: binding, total: 0, page: 1, pageSize: 25, items: [] };
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
        }
        if (request.method() !== 'GET') return route.abort();
        return route.continue();
      });
      const source = await context.newPage();
      await source.goto(hiroba + '/mypage_top.php'); await source.addScriptTag({ content: script });
      const panel = source.locator('#sakura-hiroba-export');
      await panel.locator('[data-start]').tap(); await panel.locator('[data-send]:enabled').waitFor();
      const opened = source.waitForEvent('popup'); await panel.locator('[data-send]').tap(); const receiver = await opened;
      await receiver.waitForURL(/\/account\/login\?redirect=/);
      await receiver.waitForFunction(() => document.querySelector('#__nuxt')?.__vue_app__?.config.globalProperties.$nuxt?.isHydrating === false);
      const target = new URL(receiver.url()).searchParams.get('redirect');
      assert.ok(target.startsWith(prefix + '/account/hiroba-import?channel=')); assert.equal(imports, 0);
      await receiver.locator('#login-identifier').fill(user.username);
      await receiver.locator('#login-password').fill('Synthetic-Hiroba-QA-Only!');
      await receiver.locator('form button[type=submit]').tap();
      await receiver.getByText(japanese ? '成績をインポートしました' : '成绩导入完成', { exact: true }).waitFor({ timeout: 20000 });
      await source.bringToFront(); await panel.getByText(japanese ? /取り込み完了。追加 0、更新 1/ : /导入完成：新增 0，更新 1/).waitFor();
      await receiver.bringToFront();
      assert.equal(imports, 1); assert.equal(logins, 1); assert.equal(state.locks.size, 0);
      assert.equal((await service.readUserdata(id)).songs[0].high_score, 987654);
      await receiver.screenshot({ path: evidence(`receiver-${name}.png`) });
      await source.screenshot({ path: evidence(`sender-${name}.png`) });
      if (checkGuide) {
        const guide = await context.newPage(); await guide.goto(viewer + prefix + '/docs/hiroba-import');
        await guide.waitForFunction(() => document.querySelector('#__nuxt')?.__vue_app__?.config.globalProperties.$nuxt?.isHydrating === false);
        await guide.getByRole('heading', { name: japanese ? 'Hiroba 成績のインポート' : 'Hiroba 成绩导入', exact: true }).waitFor();
        const expected = name.startsWith('iphone') ? 'iPhone / iPad' : 'Android';
        await guide.getByRole('button', { name: expected, exact: true }).waitFor();
        assert.equal(await guide.getByRole('button', { name: expected, exact: true }).getAttribute('aria-pressed'), 'true');
        await guide.getByRole('button', { name: 'iPhone / iPad', exact: true }).tap();
        await guide.getByText(japanese ? /コードが表示されるだけの場合/ : /只看到代码时，也从这个菜单操作/).waitFor();
        for (const width of [320, 390, 430]) {
          await guide.setViewportSize({ width, height: 844 });
          assert.equal(await guide.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
        }
        await guide.setViewportSize({ width: 390, height: 844 });
        assert.equal(await guide.getByRole('link', { name: japanese ? 'Hiroba スクリプトをインストール／更新' : '安装／更新 Hiroba 脚本' }).getAttribute('href'), '/userscripts/hiroba-export.user.js');
        await guide.screenshot({ path: evidence(`guide-${name}.png`), fullPage: true });
      }
      assert.deepEqual(errors, []);
      await writeFile(evidence(`mobile-${name}.json`), JSON.stringify({ profile: name, language, description: profile.description,
        browserVersion: browser.version(), physicalDevice: false, extensionInstallationTested: false,
        assets: 'production Viewer frontend; source userscript unless HIROBA_USERSCRIPT_PATH is set',
        identity: 'synthetic login API; real login form and return navigation', publication: 'isolated actual importer',
        loginReturnPreservedChannel: true, logins, imports, newLocks: state.locks.size, resultReturnedToHiroba: true,
        productionBusinessWrites: 0, guideChecked: checkGuide, pageErrors: errors, layoutNotifications }, null, 2));
      console.log(`${language} ${name}: login form, cross-tab import and result passed${checkGuide ? '; guide passed' : ''} (${profile.description})`);
    } finally { await browser.close(); }
  }, { identity: id, source: 'hiroba' });
}
