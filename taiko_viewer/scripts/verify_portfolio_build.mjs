// Candidate build only. Invoke through scripts/memory/run_build.sh; never deploy or read production config.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, copyFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

assert.ok(process.env.TMPDIR?.startsWith('/var/tmp/'), 'Use the bounded build wrapper');
const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const data = await mkdtemp(resolve(process.env.TMPDIR, 'portfolio-build-'));
const env = { ...process.env, NODE_OPTIONS: `--max-old-space-size=4096 --import ${resolve(web, 'scripts/ds/no-egress.mjs')}`,
  TAIKO_REPO_ROOT: data, NUXT_REPO_ROOT: data, TAIKO_USERDATA_DIR: resolve(data, 'userdata'), NUXT_USERDATA_DIR: resolve(data, 'userdata'),
  TAIKO_DB_HOST: 'invalid.invalid', METHOD_CALLS_DB_HOST: 'invalid.invalid', NUXT_DB_HOST: 'invalid.invalid', NUXT_BOT_DB_HOST: 'invalid.invalid',
  TAIKO_RUNTIME_ENV_FILE: resolve(data, 'absent.env'), TAIKO_SONG_DATA_PATH: resolve(data, 'songs/song_data.json'), NUXT_SONG_DATA_PATH: resolve(data, 'songs/song_data.json'),
  NUXT_ACCOUNT_CACHE_DIR: resolve(data, 'cache'), NUXT_ANNUAL_CACHE_DIR: resolve(data, 'annual'), NUXT_VIEWER_CACHE_DIR: resolve(data, 'viewer-cache'),
  NUXT_VIEWER_ACCESS_LOG_PATH: resolve(data, 'access.log'), BOT_PORTFOLIO_BASE_URL: '', BOT_PORTFOLIO_TOKEN: '' };
async function run(args, cwd = web) {
  await new Promise((done, reject) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio: 'inherit' });
    child.once('error', reject); child.once('exit', code => code === 0 ? done() : reject(new Error('Candidate build step failed')));
  });
}
try {
  for (const dir of ['userdata', 'songs', 'cache', 'annual', 'viewer-cache']) await mkdir(resolve(data, dir));
  await writeFile(resolve(data, 'songs/song_data.json'), '[]');
  await run(['scripts/prepare_tja_runtime.mjs']);
  // The existing Annual type generator resolves its shared public schema relative
  // to cwd. Give that unchanged checker a run-owned layout, not a global symlink.
  const checkRoot = resolve(data, 'checks/client/viewer');
  await mkdir(resolve(checkRoot, 'types'), { recursive: true });
  await mkdir(resolve(data, 'schemas'));
  await copyFile(process.env.TAIKO_ANNUAL_SCHEMA_PATH || '/home/sigaer/taiko/schemas/annual-summary-v4.schema.json', resolve(data, 'schemas/annual-summary-v4.schema.json'));
  await copyFile(resolve(web, 'types/annual-summary-v4.generated.ts'), resolve(checkRoot, 'types/annual-summary-v4.generated.ts'));
  await run([resolve(web, 'scripts/generate_annual_types.mjs'), '--check'], checkRoot);
  await run(['node_modules/nuxt/bin/nuxt.mjs', 'build']);
} finally { await rm(data, { recursive: true, force: true }); }
