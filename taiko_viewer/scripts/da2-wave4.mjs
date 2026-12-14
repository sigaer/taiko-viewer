import { createHash } from 'node:crypto';
import { syncOnce, localTargets } from '../server/infrastructure/da2/sync.ts';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { closePostgres, transaction } from '../server/infrastructure/da2/connection.ts';
import { confirmBinding, revokeBinding } from '../server/infrastructure/da2/binding-write.ts';
import { identity } from '../server/infrastructure/da2/identity.ts';
import { moderate } from '../server/infrastructure/da2/community-write.ts';
import { lookupChart } from '../server/infrastructure/da2/community.ts';
import { ugc } from '../server/infrastructure/da2/ugc.ts';

const user = 44001,
  mod = 44002,
  source = '94000044001';
let phase = 'guard';
function check(ok) {
  if (!ok) throw Error('Acceptance failure');
}
const key = (n) => '44000000-0000-4000-8000-' + String(n).padStart(12, '0');
async function roles() {
  for (const domain of ['identity', 'community', 'catalog', 'control', 'product', 'ugc', 'annual', 'admin']) {
    await transaction(domain, async (sql, run) => {
      const [row] = await sql`SELECT current_database() AS db,session_user AS login,current_user AS actor,
    (SELECT count(*)::int FROM pg_roles WHERE pg_has_role(session_user,oid,'SET') AND rolname<>session_user) AS roles,
    (SELECT bool_or(rolname !~ '^da2_(identity|community|catalog|control|product|ugc|annual|admin)_app$')
      FROM pg_roles WHERE pg_has_role(session_user,oid,'SET') AND rolname<>session_user) AS extra,
    has_database_privilege(session_user,current_database(),'CREATE') AS creates,
    da2_endpoint.authorized_run()::text AS active`;
      check(
        row.db === 'taiko_da2_wave4' &&
          row.login === 'taiko_viewer' &&
          row.actor === 'da2_' + domain + '_app' &&
          row.roles === 8 &&
          !row.extra &&
          !row.creates &&
          row.active === run,
      );
    });
  }
  let denied = false;
  try {
    await transaction('identity', (sql) => sql`SET LOCAL ROLE da2_identity_loader`);
  } catch (e) {
    denied = e.code === '42501';
  }
  check(denied);
  await transaction('identity', async (sql) => {
    const [row] =
      await sql`SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit OR
   has_table_privilege(current_user,'identity.binding_proof','UPDATE') AS elevated FROM pg_roles WHERE rolname=session_user`;
    check(row.elevated === false);
  });
  console.log('viewer SET roles 8 no other membership, loader denied, no proof update');
}

async function bind() {
  phase = 'binding';
  for (let i = 0; i < 2; i++) check((await confirmBinding(user, user, source, key(1))) === user);
  check((await identity.binding(user))?.taiko_id === source);
  let refused = false;
  try {
    await confirmBinding(mod, mod, '94000044002', key(2));
  } catch (e) {
    refused = e.code === 'P0001';
  }
  check(refused && !(await identity.binding(mod)));
  console.log('one-use binding committed, retry stable, missing proof refused');
}
async function revoke() {
  phase = 'revocation';
  for (let i = 0; i < 2; i++) check((await revokeBinding(user, user, key(3))) === user);
  check(!(await identity.binding(user)));
  console.log('binding revoked and replayed');
}
async function review() {
  phase = 'ugc';
  const chart = await lookupChart(2, 4);
  check(chart?.chartId === user);
  const tip = await ugc.tip(user, chart, 'Wave4 practice note', false);
  check((await ugc.tip(user, chart, tip.body, false)).tipId === tip.tipId);
  await ugc.vote(user, chart, 1, false);
  await ugc.vote(user, chart, 1, false);
  const state = await ugc.state(user, chart);
  check(state.difficultyVote === 1 && state.tip?.tipId === tip.tipId);
  const [post] = await transaction(
    'community',
    (sql, run) => sql`SELECT id FROM community.forum_threads WHERE run_id=${run} AND author_user_id=${user}`,
  );
  for (const [d, id, n] of [
    ['community', Number(post.id), 8],
    ['ugc', Number(tip.tipId), 9],
  ]) {
    phase = 'review-' + d;
    let refused = false;
    try {
      await moderate(user, key(n), d, id, 'hide', true, 'Wave4');
    } catch (e) {
      refused = e.statusCode === 403;
    }
    check(refused);
    for (let i = 0; i < 2; i++) await moderate(mod, key(n), d, id, 'hide', true, 'Wave4');
  }
  check((await ugc.state(user, chart)).tip.status === 'hidden');
  let denied = false;
  try {
    await ugc.tip(user, chart, 'Wave4', false);
  } catch (e) {
    denied = e.statusCode === 403;
  }
  check(denied);
  console.log('forum and UGC review committed, replayed, non-moderator denied, hidden edit denied');
}
async function start() {
  const child = spawn(process.execPath, ['/opt/taiko-da2/wave4-1214/viewer-build/index.mjs'], {
    stdio: 'ignore',
  });
  const ended = once(child, 'exit');
  const stop = async () => {
    child.kill('SIGTERM');
    await ended;
  };
  try {
    for (let i = 0; i < 120; i++) {
      check(child.exitCode === null);
      try {
        await request('/api/account/profile', 401);
        return stop;
      } catch (e) {
        if (e.cause?.code !== 'ECONNREFUSED') throw e;
      }
      await sleep(200);
    }
    throw Error('timeout');
  } catch (e) {
    await stop();
    throw e;
  }
}
async function request(path, expected, body, cookie) {
  phase = path;
  const headers = { 'content-type': 'application/json', 'x-forwarded-proto': 'https' };
  if (cookie) headers.cookie = cookie;
  const res = await fetch('http://127.0.0.1:37565' + path, {
    headers,
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
  });
  if (res.status !== expected) {
    console.log('status', path, res.status, expected);
    throw Error('HTTP status');
  }
  return res;
}
async function login() {
  let stop = await start();
  try {
    const password = readFileSync(process.env.CREDENTIALS_DIRECTORY + '/qa-password', 'utf8');
    const res = await request('/api/account/auth/login', 200, { identifier: 'wave4_user', password });
    const set = res.headers.getSetCookie().find((s) => s.startsWith('stv_session='));
    check(set && /HttpOnly/i.test(set) && /Secure/i.test(set) && /SameSite=Lax/i.test(set));
    const cookie = set.split(';')[0];
    const account = await res.json();
    check(account.user.id === user && cookie === 'stv_session=' + account.sessionToken);
    console.log('HTTP password login and Secure HttpOnly SameSite cookie');
    const note = { content: 'Wave4 committed feedback', requestId: key(4) };
    const post = {
      sectionSlug: 'wave4',
      threadType: 'discussion',
      title: 'Wave4 acceptance thread',
      contentBlocks: [{ type: 'paragraph', text: 'Isolated Wave4 publication.' }],
      requestId: key(5),
    };
    await request('/api/forum/feedback', 200, note, cookie);
    const first = await (await request('/api/forum/threads', 200, post, cookie)).json();
    check(first.title === post.title && first.author.id === user);
    console.log('committed feedback and thread');
    await stop();
    stop = await start();
    await request('/api/forum/feedback', 200, note, cookie);
    await request('/api/forum/feedback', 409, { ...note, content: 'altered' }, cookie);
    const again = await (await request('/api/forum/threads', 200, post, cookie)).json();
    check(again.id === first.id);
    await request('/api/account/auth/logout', 200, {}, cookie);
    await request('/api/forum/feedback', 401, note, cookie);
    check((await identity.browser(account.sessionToken)) === null);
    console.log('Nuxt restart cookie persisted, repeated POST stable, changed feedback 409, logout 401');
  } finally {
    await stop();
  }
}
async function sync() {
  phase = 'account sync';
  const bound = await identity.binding(user);
  check(bound?.taiko_id === source);
  const binding = { id: String(bound.id), taiko_id: source, source: bound.source, manual_account_id: null };
  const targetIds = (await localTargets()).map((t) => t.id);
  const hash = createHash('sha256')
    .update(JSON.stringify({ version: 1, userId: user, binding, targetIds }))
    .digest('hex');
  const request = {
    requestId: key(12).replaceAll('-', ''),
    requestHash: hash,
    userId: user,
    binding,
    targetIds,
  };
  const first = await syncOnce(request, 1800000);
  check(first.status === 'success' && (await syncOnce(request, 1800000)).id === first.id);
  check((await identity.binding(user))?.id === bound.id);
  console.log('sync committed with matching bound account, log digest and identical retry');
}
async function cold() {
  const stop = await start();
  try {
    const chart = await lookupChart(2, 4);
    check((await ugc.state(user, chart)).tip.status === 'hidden');
    const page = await (await request('/api/forum/threads', 200)).json();
    check(page.total === 0 && !(await identity.binding(user)));
    const password = readFileSync(process.env.CREDENTIALS_DIRECTORY + '/qa-password', 'utf8');
    const res = await request('/api/account/auth/login', 200, { identifier: 'wave4_user', password });
    const cookie = res.headers
      .getSetCookie()
      .find((s) => s.startsWith('stv_session='))
      .split(';')[0];
    const note = { content: 'Wave4 committed feedback', requestId: key(4) };
    const proof = { bindingId: 44004, taikoId: '94000044004', requestId: key(14) };
    const revoke = { bindingId: 44004, requestId: key(15) };
    await request(
      '/api/account/bindings/confirm',
      409,
      { ...proof, taikoId: '94000044005', requestId: key(16) },
      cookie,
    );
    for (let i = 0; i < 2; i++) await request('/api/account/bindings/confirm', 200, proof, cookie);
    check((await identity.binding(user))?.taiko_id === proof.taikoId);
    for (let i = 0; i < 2; i++) {
      const result = await (await request('/api/account/bindings/remove', 200, revoke, cookie)).json();
      check(result.ok && result.remainingCount === 0 && result.removedTaikoId === proof.taikoId);
    }
    check(!(await identity.binding(user)));
    console.log('authenticated HTTP confirm and remove committed and replayed, invalid proof 409');
    await Promise.all([1, 2].map(() => request('/api/forum/feedback', 200, note, cookie)));
    await request('/api/account/auth/logout', 200, {}, cookie);
    await request('/api/forum/feedback', 401, note, cookie);
    console.log('fresh login and simultaneous feedback replay, logout verified');
    console.log('cold Nuxt and repository hidden forum and tip, revoked binding');
  } finally {
    await stop();
  }
}
async function main() {
  const args = process.argv.slice(2);
  check(args.length === 3 && args[0] === '--scope' && args[1] === 'taiko-full');
  if (args[2] === '--dry-run') return;
  check(
    args[2] === '--apply' &&
      process.env.TAIKO_DA2_WRITE_TRIAL === 'wave4' &&
      process.env.TAIKO_DA2_MODE === 'production' &&
      process.env.TAIKO_DA2_RUN_ID === 'e417d258-bd3e-47da-8b61-2bb15e43e03b',
  );
  await roles();
  await { bind, login, moderate: review, revoke, sync, 'sync-restart': sync, 'cold-viewer': cold }[
    process.env.DA2_CASE
  ]();
}
try {
  await main();
} catch (e) {
  console.log(
    'hold',
    phase,
    e.name,
    e.code || e.statusCode || '',
    String(e.stack)
      .split('\n')
      .filter((t) => t.includes('file:///'))
      .slice(0, 3)
      .map((x) => x.split('/').pop())
      .join(' '),
  );
  process.exitCode = 1;
} finally {
  await closePostgres();
}
