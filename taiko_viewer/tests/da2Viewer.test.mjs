import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import cp, { execFileSync } from 'node:child_process';
import { syncBuiltinESMExports, registerHooks } from 'node:module';
import { IncomingMessage, ServerResponse } from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { Socket } from 'node:net';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createEvent } from 'h3';
import mysql from 'mysql2/promise';
import { installSchemaModuleLoader } from '../scripts/schema_module_loader.mjs';

function http(headers = {}) {
  const req = new IncomingMessage(new Socket());
  req.headers = headers;
  req.method = 'GET';
  req.url = '/api/account';
  return createEvent(req, new ServerResponse(req));
}

test(
  'Viewer accounts, sync, goals, growth, community and annual features use one isolated PostgreSQL run',
  { skip: !process.env.DA2_TEST_SOCKET },
  async (t) => {
    const guideCopy = new URL('../server/services/content/guideNotes.ja.json', import.meta.url);
    const compat = registerHooks({
      resolve(specifier, context, next) {
        if (['node:sqlite', 'better-sqlite3', 'sqlite3'].includes(specifier)) throw Error('SQLite disabled');
        if (specifier.endsWith('/da2/compute-channel.ts') && context.parentURL?.endsWith('/account/profile-source.ts')) {
          // Exercise the worker projection directly without a systemd socket.
          const direct = `
            import { execFileSync } from 'node:child_process';
            export function computeChannel(kind, args) {
              if (kind !== 'current') throw new Error('Unexpected worker request');
              const program = 'import json,sys; from da2.ops.read_worker import current; print(json.dumps(current(sys.argv[1:])))';
              return execFileSync('python3', ['-B', '-c', program, ...args], {
                env: { ...process.env, PYTHONPATH: ${JSON.stringify(PYTHONPATH)}, TAIKO_RUNTIME_ENV_FILE:'/nonexistent' }
              });
            }`;
          return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(direct) };
        }
        if (specifier.endsWith('/da2/account-channel.ts') && context.parentURL?.endsWith('/utils/account/sync.ts')) {
          // The isolated cluster has no account worker or external credential store.
          const channel = next(specifier, context).url;
          const fixture = `
            export { withWriteOwner } from "${channel}";
            export async function tokenAction(binding, credential, action) {
              if (action !== 'status' || binding.taiko_id !== '10000001' || !credential)
                throw new Error('Unexpected credential request');
              return { available: false, status: null };
            }`;
          return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(fixture) };
        }
        try {
          return next(specifier, context);
        } catch (e) {
          if (e.code === 'ERR_UNSUPPORTED_DIR_IMPORT') return next(specifier + '/index.ts', context);
          throw e;
        }
      },
      load(url, ctx, next) {
        if (
          (url === guideCopy.href || /\/(?:package|locales\/(?:zh|ja))\.json$/.test(url)) &&
          url.startsWith(new URL('../', import.meta.url).href) &&
          !url.includes('/node_modules/')
        ) {
          return {
            format: 'module',
            shortCircuit: true,
            source: 'export default ' + fs.readFileSync(new URL(url), 'utf8'),
          };
        }
        if (
          url.endsWith('.json') &&
          url.startsWith(new URL('../', import.meta.url).href) &&
          !url.includes('/node_modules/')
        ) {
          throw Error('Unexpected business JSON ' + url);
        }
        return next(url, ctx);
      },
    });
    const loader = installSchemaModuleLoader();
    const run = randomUUID();
    process.env.TAIKO_DA2_RUN_ID = run;
    const sibling = fileURLToPath(new URL('../../../taiko-bot/', import.meta.url));
    const bot = resolve(process.env.TAIKO_BOT_REPO ||
      (fs.existsSync(sibling + 'da2') ? sibling : fileURLToPath(new URL('../../../../taiko-bot/', import.meta.url)))) + '/';
    const spawn = cp.spawn;
    const PYTHONPATH = [
      bot,
      process.env.PYTHONPATH,
      ...[
        'python-memory-runtime',
        'taiko-application/src',
        'taiko-application',
        'sakura-taiko-core',
        'sakura-taiko-contract',
      ].map((pkg) => bot + 'packages/' + pkg),
    ].join(':');
    execFileSync('python3', ['-B', 'tests/da2_viewer_fixture.py'], {
      env: { ...process.env, PYTHONPATH, TAIKO_BOT_REPO: bot, TAIKO_RUNTIME_ENV_FILE: '/nonexistent' },
    });
    const createPool = mysql.createPool;
    let mysqlCalls = 0;
    mysql.createPool = () => {
      mysqlCalls++;
      throw Error('MySQL disabled');
    };
    let legacyReads = 0;
    for (const [mod, methods] of [
      [fs, ['readFileSync', 'openSync', 'statSync']],
      [fsp, ['open', 'readFile', 'stat', 'access']],
    ]) {
      for (const method of methods) {
        const original = mod[method];
        t.mock.method(mod, method, (path, ...args) => {
          if (
            /(?:\.json(?:l)?$|\.sqlite|\.taiko-publications|\/userdata(?:\/|$))/.test(String(path)) &&
            !String(path).includes('/node_modules/') &&
            ![guideCopy.href, guideCopy.pathname].includes(String(path)) &&
            !/package\.json$|contract-v1\.json$|\/locales\/(?:zh|ja)\.json$/.test(String(path))
          ) {
            legacyReads++;
            throw Error('Business storage disabled');
          }
          return original(path, ...args);
        });
      }
    }
    syncBuiltinESMExports();
    t.after(() => {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    });
    const db = await import('../server/utils/account-db.ts');
    t.after(async () => {
      await closePostgres();
      mysql.createPool = createPool;
      loader.deregister();
      compat.deregister();
      delete process.env.TAIKO_DA2_RUN_ID;
    });
    const auth = await import('../server/utils/account/auth.ts');
    const shared = await import('../server/internal/account/shared.ts');
    const { requireDeveloperToken } = await import('../server/utils/account/developer.ts');
    const { product } = await import('../server/infrastructure/da2/product.ts');
    const { transaction, closePostgres } = await import('../server/infrastructure/da2/connection.ts');
    const { browserAccount } = await import('../server/services/reverse-oidc/interaction.ts');
    const { findViewerOidcAccount } = await import('../server/services/reverse-oidc/account.ts');
    const { authorizationBinding, databaseAdapter } = await import(
      '../server/services/reverse-oidc/adapter.ts'
    );
    const { consent } = await import('../server/infrastructure/da2/oidc.ts');
    assert.equal('getAccountDb' in db, false, 'no alternate database connection in server code');
    await assert.rejects(
      auth.loginAccount(http(), { identifier: 'qa', password: 'bad' }),
      (e) => e.statusCode === 401,
    );
    const login = await auth.loginAccount(http(), { identifier: 'qa', password: 'fixture-password' });
    const event = http({ cookie: 'stv_session=' + login.sessionToken });
    assert.equal(login.user.id, 42);
    assert.equal((await auth.getCurrentAccountSummary(event)).email, 'qa@example.invalid');
    assert.equal((await shared.getCurrentBindingRow(42)).taiko_id, '10000001');
    const [activity] = await transaction(
      'product',
      (sql, r) =>
        sql`SELECT count(*)::int AS n FROM product.web_user_daily_activity WHERE run_id=${r} AND user_id=42`,
    );
    assert.equal(activity.n, 1);
    const annual = await import('../server/services/account/annual-summary/access.ts');
    const policy = await import('../server/services/account/annual-summary/policy.ts');
    assert.equal((await annual.requireAccountAnnualSummaryUser(event)).id, 42);
    assert.equal(await annual.hasAccountAnnualSummaryAccess(999), false);
    await assert.rejects(policy.assertAnnualTaskAllowed('rendering'), (e) => e.statusCode === 410);
    await assert.rejects(policy.assertAnnualTaskAllowed('generation'), (e) => e.statusCode === 410);
    const { listForumSections } = await import('../server/utils/forum/threads.ts');
    const [section] = await listForumSections();
    assert.deepEqual([section.threadCount, section.featuredThreadCount, section.postCount], [1, 1, 1]);
    const { resolveChart } = await import('../server/services/ugc/chart.ts');
    assert.equal((await resolveChart(1001, 3)).chartId, 1);
    await assert.rejects(resolveChart(1001, 4), (e) => e.statusCode === 410);
    const { recordAdminAction, listAdminActionLogs } = await import('../server/utils/admin/audit.ts');
    const log = {
      actorType: 'admin',
      source: 'qa',
      targetType: 'chart',
      targetKey: 'chartA',
      action: 'read',
      extra: { id: 1 },
    };
    const auditId = await recordAdminAction(log);
    const audit = await listAdminActionLogs({ source: 'qa', keyword: 'charta', excludeActions: ['login'] });
    assert.equal(audit.total, 1);
    assert.equal(audit.items[0].id, auditId);
    assert.deepEqual(audit.items[0].extra, log.extra);
    assert.equal((await listAdminActionLogs({ excludeActions: ['read'] })).total, 0);
    const actor = await browserAccount(event);
    assert.equal(actor.subject, '42');
    const oidc = await findViewerOidcAccount(db.accountStore(), '42', 'OurTaiko');
    assert.deepEqual(await oidc.claims('id_token', 'openid email'), {
      sub: '42',
      email_verified: true,
      email: 'qa@example.invalid',
    });
    const csrf = createHash('sha256').update('qa').digest('hex');
    assert.equal(await consent.offer('example', csrf, actor), true);
    assert.equal(await consent.take('example', csrf, actor), true);
    assert.equal(await consent.take('example', csrf, actor), false);
    const Adapter = databaseAdapter();
    const { verifyDocuments } = await import('./da2Documents.mjs');
    await verifyDocuments(transaction, Adapter);
    const grant = new Adapter('Grant'),
      code = new Adapter('AuthorizationCode');
    await authorizationBinding.run(actor, () => grant.upsert('g1', { scope: 'openid' }, 600));
    const payload = { grantId: 'g1', uid: 'qa', extra: { 'a/~': [2, true, null, '中文'] } };
    await code.upsert('c1', payload, 300);
    assert.deepEqual(await code.findByUid('qa'), payload);
    const outcomes = await Promise.allSettled(Array.from({ length: 8 }, () => code.consume('c1')));
    assert.equal(outcomes.filter((r) => r.status === 'fulfilled').length, 1);
    assert.ok((await code.find('c1')).consumed);
    const { currentSongs } = await import('../server/services/account/profile-source.ts');
    assert.deepEqual(await currentSongs('70000987'), {songs:[], songNo:0});
    assert.deepEqual(await currentSongs('70000987', 1541), {songs:[], songNo:1541});
    await assert.rejects(currentSongs('70000987', Number.NaN), e => e.statusCode === 503);
    const sync = await import('../server/utils/account/sync.ts');
    const logs = await import('../server/internal/account/sync.ts');
    let invocations = 0;
    let dropResponse = false;
    const exec = cp.execFile;
    t.mock.method(cp, 'spawn', (program, args, options) => {
      assert.deepEqual(args.slice(0, 3), ['-I', '-m', 'taiko_store.bridge']);
      return spawn('python3', ['-B', ...args.slice(1)], { ...options, env: { ...options.env, PYTHONPATH } });
    });
    t.mock.method(cp, 'execFile', (program, args, options, cb) => {
      assert.deepEqual(args, ['-I', '-B', '-m', 'taiko_bot.cli.account_sync_cli']);
      assert.equal(options.env.TAIKO_DA2_RUN_ID, run);
      assert.equal(options.env.TAIKO_DB_PASSWORD, undefined);
      invocations++;
      return exec(
        'python3',
        ['-B', bot + 'tests/da2/runtime_score_worker.py'],
        { ...options, env: { ...options.env, PYTHONPATH } },
        (err, stdout, stderr) => {
          if (!dropResponse) return cb(err, stdout, stderr);
          assert.equal(err, null);
          assert.equal(JSON.parse(stdout).ok, true);
          cb(Error('simulated lost response'));
        },
      );
    });
    syncBuiltinESMExports();
    const request = { profileId: '88', targetIds: ['sakura-bot'], requestId: randomUUID() };
    await assert.rejects(
      sync.submitAccountSync(event, { ...request, targetIds: ['unknown'] }),
      (e) => e.statusCode === 400,
    );
    const nodeCount = () => transaction('product', async (sql, r) =>
      Number((await sql`SELECT count(*) FROM product.document_node WHERE run_id=${r}`)[0].count));
    const beforeSync = await nodeCount();
    await assert.rejects(sync.submitAccountSync(event, { ...request, receiptOnly: true }), e => e.statusCode === 503);
    assert.equal(invocations, 0);
    const result = await sync.submitAccountSync(event, request);
    assert.equal(result.log.status, 'success');
    assert.equal(await nodeCount(), beforeSync);
    await transaction('product', async (sql, r) => {
      const [log] = await sql`SELECT target_ids,results,signed_results,target_ids_json_document,result_json_document
        FROM product.web_data_sync_logs WHERE run_id=${r} AND id=${result.log.id}`;
      assert.deepEqual(log.target_ids, request.targetIds);
      assert.equal(log.results[0].ok, true);
      assert.equal(log.target_ids_json_document, null);
      assert.equal(log.result_json_document, null);
      assert.equal(log.signed_results, null);
    });
    assert.deepEqual((await sync.submitAccountSync(event, { ...request, receiptOnly: true })).log, result.log);
    await assert.rejects(sync.submitAccountSync(event, { ...request, receiptOnly: true, targetIds: ['other'] }),
      e => e.statusCode === 503);
    assert.equal(invocations, 1);
    assert.equal(result.goalEvaluation.outcome, 'no-active-goal');
    assert.ok(result.log.originalBytes > 0 && result.log.compressedBytes > 0);
    assert.deepEqual((await sync.submitAccountSync(event, request)).log, result.log);
    assert.deepEqual(logs.toPublicSyncLog(await logs.getLastSyncLogRow(42)), result.log);
    // Historical receipts signed the result's original object key order.
    const { logHash } = await import('../server/infrastructure/da2/sync-log.ts');
    const saved = await logs.getLastSyncLogRow(42);
    const wire = JSON.stringify(JSON.parse(saved.result_json).map((row) =>
      Object.fromEntries(Object.entries(row).reverse())));
    assert.notEqual(wire, saved.result_json);
    await assert.rejects(transaction('product', (sql, r) => sql`UPDATE product.web_data_sync_logs
      SET signed_results='[]' WHERE run_id=${r} AND id=${saved.id}`), { code: '23514' });
    await transaction('product', async (sql, r) => {
      await sql`UPDATE product.web_data_sync_logs SET signed_results=${wire}
        WHERE run_id=${r} AND id=${saved.id}`;
      await sql`UPDATE product.web_data_sync_receipts SET
        log_hash=${logHash({ ...saved, result_json: wire })} WHERE run_id=${r} AND log_id=${saved.id}`;
    });
    assert.equal((await logs.getLastSyncLogRow(42)).result_json, wire);
    assert.deepEqual((await sync.submitAccountSync(event, { ...request, receiptOnly: true })).log, result.log);
    assert.equal(invocations, 1);
    await assert.rejects(
      sync.submitAccountSync(event, { ...request, requestId: randomUUID() }),
      (e) => e.statusCode === 429,
    );
    assert.equal(invocations, 1);
    const { withDomainScoreRead, withDomainScoreWrite } = await import(
      '../server/services/taiko-domain/publication.ts'
    );
    const { getDomainScoreReader } = await import('../server/services/taiko-domain/read.ts');
    const overview = await sync.getAccountSyncOverview(event);
    assert.equal(overview.hasUserdata, true);
    assert.equal(overview.targets[0].id, 'sakura-bot');
    assert.equal(overview.lastSync.id, result.log.id);
    assert.ok(overview.cooldownRemainingSeconds > 0);
    const source = '10000001';
    const initial = await shared.readUserdata(source);
    assert.equal(initial.songs[0].high_score, 345678);
    initial.songs[0].high_score = 456789;
    await withDomainScoreWrite(source, async () => {
      await shared.writeUserdataWithHistory(source, initial, 'manual-score');
      assert.equal((await shared.readUserdata(source)).songs[0].high_score, 456789);
    });
    await withDomainScoreRead(source, async () => {
      const reader = getDomainScoreReader();
      const names = await reader.listHistory(source);
      const history = await Promise.all(names.map((name) => reader.readHistory(source, name)));
      assert.ok(history.some((text) => JSON.parse(text).songs[0]?.high_score === 456789));
      assert.equal((await shared.readUserdata(source)).songs[0].high_score, 456789);
    });
    // Only the fixture clock is moved. Drop a real successful worker response after the Bot commits.
    await transaction(
      'product',
      (sql, r) =>
        sql`UPDATE product.web_data_sync_logs SET created_at=now()-interval '31 minutes' WHERE run_id=${r}`,
    );
    dropResponse = true;
    const lost = { ...request, requestId: randomUUID() };
    await assert.rejects(sync.submitAccountSync(event, lost), (e) => e.statusCode === 503);
    await closePostgres();
    await assert.rejects(sync.submitAccountSync(event, lost), (e) => e.statusCode === 503);
    await assert.rejects(
      sync.submitAccountSync(event, { ...request, requestId: randomUUID() }),
      (e) => e.statusCode === 503,
    );
    assert.equal(invocations, 2);
    await assert.rejects(
      transaction('product', (sql) => sql`SELECT id FROM identity.web_user_accounts LIMIT 1`),
      (e) => e.code === '42501',
    );
    globalThis.useRuntimeConfig = () => ({ developerApiClientDailyLimit: 2, developerApiV1: true });
    t.after(() => {
      delete globalThis.useRuntimeConfig;
    });
    const { verifyProduct } = await import('./da2Product.mjs');
    await verifyProduct(db, source, shared);
    const { verifyCommunity } = await import('./da2Community.mjs');
    await verifyCommunity({ http, event, transaction });
    const social = await import("../server/utils/forum/social.ts");
    const me = await social.getForumMeSummary(event);
    assert.equal(me.user.id, 42);
    assert.equal(me.currentBinding.taikoId, "10000001");
    assert.equal(me.unreadNotificationCount, 0);
    if (process.env.DA2_TEST_DB === 'da2_wave1_test') {
      const sealed = '10000009';
      execFileSync('python3', ['-B', bot + 'tests/da2/runtime_current_fixture.py', run, sealed], {
        env: { ...process.env, PYTHONPATH, TAIKO_BOT_REPO: bot, TAIKO_RUNTIME_ENV_FILE: '/nonexistent' },
      });
      const { readGoalSnapshot } = await import('../server/services/goals/snapshot.ts');
      await withDomainScoreRead(sealed, async () => {
        assert.equal((await readGoalSnapshot(sealed, true)).provenance, null);
        const [data, days] = await Promise.all([
          shared.readUserdata(sealed),
          getDomainScoreReader().readDailyAbility(sealed),
        ]);
        assert.equal(data.songs[0].high_score, 345678);
        assert.deepEqual(days.days, {});
        assert.deepEqual(await getDomainScoreReader().listHistory(sealed), []);
        await assert.rejects(shared.writeUserdataWithHistory(sealed, initial, 'manual-score'),
          (error) => error.statusCode === 503);
      });
      // The test bridge has no account worker. Check the production channel's
      // owner gate explicitly before any socket is opened for the other card.
      const { openScoreWrite, withWriteOwner } = await import('../server/infrastructure/da2/account-channel.ts');
      const owner = await shared.getCurrentBindingRow(42);
      assert.equal(owner.taiko_id, source);
      assert.throws(() => openScoreWrite(sealed, 30), (error) => error.statusCode === 503);
      await withWriteOwner(owner, 'synthetic', async () => {
        assert.throws(() => openScoreWrite(sealed, 30), (error) => error.statusCode === 503);
      });
      assert.equal((await shared.readUserdata(sealed)).songs[0].high_score, 345678);
    }
    const developer = http({ authorization: 'Bearer synthetic-developer-key' });
    assert.equal((await requireDeveloperToken(developer)).id, 123);
    const authority = await import('../server/services/developer-api-v1/authority.ts');
    const { publicRead } = await import('../server/services/developer-api-v1/read.ts');
    const { getSongCatalog, getRatingEntries } = await import('../server/services/content/songs.ts');
    assert.equal((await getSongCatalog())[0].song_name, 'Demo');
    assert.equal((await getRatingEntries())[0].id, 1001);
    assert.deepEqual((await publicRead(http(), 'meta')).capabilities, ['catalog:read', 'profile:read', 'scores:read', 'account:read']);
    const publicSongs = JSON.parse(await publicRead(http(), 'songs'));
    assert.deepEqual(publicSongs.items[0].aliases, ['fixture']);
    assert.deepEqual(publicSongs.items[0].charts, [{ difficulty: 3, level: 7 }]);
    const api = await authority.publicApiDb();
    assert.equal(await authority.sessionOwner(event, api), '42');
    await assert.rejects(authority.sessionOwner(developer, api), (e) => e.status === 401);
    const attempts = await Promise.allSettled(
      Array.from({ length: 6 }, () => authority.publicIdentity(developer, api)),
    );
    assert.equal(attempts.filter((v) => v.status === 'fulfilled').length, 2);
    assert.equal(attempts.filter((v) => v.reason?.status === 429).length, 4);
    await product.revoke(42);
    await assert.rejects(authority.publicIdentity(developer, api), (e) => e.status === 401);
    await assert.rejects(requireDeveloperToken(developer), (e) => e.statusCode === 401);
    await auth.logoutAccount(event);
    assert.equal(await auth.getCurrentAccountSummary(event), null);
    assert.equal(await browserAccount(event), null);
    assert.equal(await code.find('c1'), undefined);
    await assert.rejects(code.upsert('c2', payload, 300));
    process.env.TAIKO_DA2_RUN_ID = randomUUID();
    await assert.rejects(shared.getCurrentBindingRow(42), /switch/);
    delete process.env.TAIKO_DA2_RUN_ID;
    assert.equal('getAccountDb' in db, false, 'no alternate database connection in server code');
    assert.equal(legacyReads, 0);
    assert.equal(mysqlCalls, 0);
  },
);
