import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSchemaModuleLoader } from '../scripts/schema_module_loader.mjs';

test('feed uses the configured session and reports missing credentials without silently changing to guest', async t => {
  const loader = installSchemaModuleLoader();
  t.after(() => loader.deregister());
  const { readBilibiliSession, getBilibiliAuthCookieHeader } = await import('../server/services/bilibili/session.ts');
  const dir = await mkdtemp(join(process.env.QA_RUN_TMPDIR || tmpdir(), 'feed-session-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const config = {};
  const previous = globalThis.useRuntimeConfig;
  globalThis.useRuntimeConfig = () => config;
  t.after(() => {
    if (previous === undefined) delete globalThis.useRuntimeConfig;
    else globalThis.useRuntimeConfig = previous;
  });
  for (const key of ['BILIBILI_SESSDATA_FILE', 'BILIBILI_SESSDATA', 'BILIBILI_COOKIE']) {
    const before = process.env[key];
    delete process.env[key];
    t.after(() => { if (before !== undefined) process.env[key] = before; });
  }

  assert.equal((await readBilibiliSession()).authenticated, false);
  const credential = join(dir, 'session');
  process.env.BILIBILI_SESSDATA_FILE = credential;
  await assert.rejects(readBilibiliSession(), {statusCode: 503});
  await writeFile(credential, '\n');
  await assert.rejects(readBilibiliSession(), {statusCode: 503});
  await writeFile(credential, 'synthetic\n');
  const session = await readBilibiliSession();
  assert.equal(session.authenticated, true);
  assert.equal(session.sessData, 'synthetic');
  config.bilibiliCookie = 'example=guest';
  assert.equal((await readBilibiliSession()).authenticated, false);
  config.bilibiliCookie = 'example=1; SESSDATA=fixture';
  const complete = await readBilibiliSession();
  assert.equal(complete.authenticated, true);
  assert.equal(await getBilibiliAuthCookieHeader(complete), config.bilibiliCookie);
});
