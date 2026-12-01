import test from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { readFile } from 'node:fs/promises';
import { createApp, createRouter, toNodeListener, getCookie, createError } from 'h3';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { portfolioFixture } from './fixtures/portfolio.mjs';
import { createPortfolioService } from '../server/services/recommendation-portfolio/service.ts';
import { createFeedbackRequest } from '../server/services/recommendation-feedback/service.ts';
import { feedbackHandler } from '../server/services/recommendation-feedback/http.ts';
import type { Observation } from '../server/services/recommendation-feedback/outcome.ts';

test('private H3 routes + MySQL: migrate, save, race, replay, rotation, follow-up, switch and roll back', async () => {
  const socketPath = process.env.TAIKO_FEEDBACK_TEST_SOCKET;
  assert.ok(
    socketPath && process.env.QA_RUN_TMPDIR && socketPath.startsWith(process.env.QA_RUN_TMPDIR + '/')
  );
  const db = mysql.createPool({ socketPath, user: 'root', database: 'feedback_test', connectionLimit: 4 });
  const runSql = async (name: string) => {
    const sql = await readFile(
      new URL('../scripts/sql/recommendation-feedback/' + name + '.sql', import.meta.url),
      'utf8'
    );
    for (const statement of sql
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean))
      await db.query(statement);
  };
  const app = createApp(),
    router = createRouter(),
    server = createServer(toNodeListener(app));
  try {
    const [[actual]] = await db.query<any[]>('SELECT DATABASE() AS name');
    assert.equal(actual.name, 'feedback_test');
    assert.equal(process.env.TAIKO_ALLOW_TEST_DB_MUTATION, '1');
    await db.query('CREATE TABLE web_user_accounts (id BIGINT UNSIGNED PRIMARY KEY)');
    await db.query(
      'CREATE TABLE web_taiko_bindings (id BIGINT UNSIGNED PRIMARY KEY,user_id BIGINT UNSIGNED,taiko_id VARCHAR(32),source VARCHAR(32),manual_account_id VARCHAR(32),is_current INT)'
    );
    await db.query('INSERT INTO web_user_accounts VALUES(1),(2)');
    await db.query(
      "INSERT INTO web_taiko_bindings VALUES(11,1,'7','wahlap',NULL,1),(12,1,'8','wahlap',NULL,0),(22,2,'9','wahlap',NULL,1)"
    );
    await runSql('up');
    await runSql('up');
    const c = portfolioFixture(),
      portfolio = createPortfolioService(c.deps);
    const snapshot = (await portfolio(1)) as any;
    const pub: Observation = {
      id: snapshot.sourcePublicationId,
      sequence: 24,
      source: 'native',
      observedAt: '2026-01-01T00:00:00Z',
      scoreCatalogRevision: 'chart-version',
      catalogRevision: snapshot.viewerCatalogRevision,
      records: new Map([[snapshot.modules.pb[0].chartId, { song_no: 1, level: 4, high_score: 900000 }]]),
      ability: null
    };
    const request = createFeedbackRequest({
      db: () => db,
      binding: c.deps.binding,
      withScores: c.deps.withScores,
      portfolio,
      observation: async () => pub
    });
    const user = async (event: any) => {
      const id = Number(getCookie(event, 'fixture'));
      if (![1, 2].includes(id)) throw createError({ statusCode: 401 });
      return { id };
    };
    const path = '/api/account/recommendation/portfolio/:batchId';
    for (const kind of ['feedback', 'review'] as const)
      router.get(path + '/' + kind, feedbackHandler(kind, false, user, request));
    for (const kind of ['feedback', 'attempt'] as const)
      router.put(path + '/actions/:actionId/' + kind, feedbackHandler(kind, true, user, request));
    app.use(router);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + (server.address() as any).port;
    const url = origin + path.replace(':batchId', snapshot.batchId);
    const card = snapshot.modules.pb[0],
      action = '/actions/' + card.actionId + '/';
    async function call(suffix: string, body?: any, owner = 1, requestOrigin = origin) {
      const response = await fetch(url + suffix, {
        method: body ? 'PUT' : 'GET',
        headers: { cookie: 'fixture=' + owner, origin: requestOrigin, 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      return { code: response.status, data: await response.json() };
    }
    const empty = await call('/feedback');
    assert.equal(empty.data.actions.length, 0);
    const cmd = {
      revision: 0,
      context: empty.data.context,
      idempotencyKey: randomUUID(),
      feedbackStatus: 'ACCEPT'
    };
    assert.equal((await call('/feedback', undefined, 0)).code, 401);
    assert.equal((await call(action + 'feedback', cmd, 1, 'https://other.invalid')).code, 403);
    assert.equal((await call(action + 'feedback', { ...cmd, taikoId: '7' })).code, 400);
    assert.equal((await call('/actions/' + '1'.repeat(64) + '/feedback', cmd)).code, 404);
    const concurrent = await Promise.all([call(action + 'feedback', cmd), call(action + 'feedback', cmd)]);
    assert.deepEqual(
      concurrent.map((r) => r.code),
      [200, 200]
    );
    assert.equal(concurrent[0].data.feedbackId, concurrent[1].data.feedbackId);
    assert.equal(concurrent[0].data.attemptStatus, 'UNREPORTED');
    const schema = JSON.parse(await readFile(new URL('../../docs/recommendation-feedback-r24/RecommendationFeedback-v1.schema.json', import.meta.url), 'utf8'));
    const ajv = new Ajv2020(); addFormats(ajv);
    const validate = ajv.compile(schema);
    assert.ok(validate(concurrent[0].data), ajv.errorsText(validate.errors));
    assert.equal((await call(action + 'feedback', { ...cmd, feedbackStatus: 'REJECT' })).code, 409);
    assert.equal((await call('/actions/' + snapshot.modules.pb[1].actionId + '/feedback', cmd)).code, 409);
    c.snapshot.batchId = 'f'.repeat(32);
    const attempt = {
      revision: 1,
      context: cmd.context,
      idempotencyKey: randomUUID(),
      attemptStatus: 'TRIED'
    };
    const beforeCalls = c.calls.length;
    const race = await Promise.all([
      call(action + 'attempt', attempt),
      call(action + 'attempt', { ...attempt, idempotencyKey: randomUUID() })
    ]);
    assert.deepEqual(race.map((r) => r.code).sort(), [200, 409]);
    assert.equal((await call(action + 'feedback', cmd)).data.revision, 2);
    assert.equal(c.calls.length, beforeCalls);
    assert.equal((await call('/actions/' + snapshot.modules.pb[1].actionId + '/feedback', cmd)).code, 404);
    pub.id = 'c'.repeat(32);
    pub.sequence++;
    pub.observedAt = '2026-12-01T10:00:00Z';
    pub.records.set(card.chartId, { song_no: card.songId, level: card.course, high_score: 925000 });
    const review = (await call('/review')).data;
    assert.equal(review.actions[0].outcome.status, 'CHALLENGE_REACHED');
    assert.equal(review.actions[0].card.target, card.target);
    assert.equal(review.actions[0].actionDigest, concurrent[0].data.actionDigest);
    assert.equal((await call('/review', undefined, 2)).data.actions.length, 0);
    const [events] = await db.query<any[]>(
      'SELECT revision,kind FROM web_recommendation_feedback_events ORDER BY revision'
    );
    assert.deepEqual(
      events.map((e) => [e.revision, e.kind]),
      [
        [1, 'feedback'],
        [2, 'attempt']
      ]
    );
    await db.query('UPDATE web_taiko_bindings SET is_current=(id=12) WHERE user_id=1');
    assert.equal(
      (await call(action + 'feedback', { ...cmd, revision: 2, idempotencyKey: randomUUID() })).code,
      409
    );
    c.binding = { id: 12, taiko_id: '8', source: 'wahlap' };
    assert.equal((await call('/feedback')).data.actions.length, 0);
    assert.equal((await call(action + 'attempt', attempt)).code, 409);
    await runSql('down');
    await runSql('up');
    const [[count]] = await db.query<any[]>('SELECT COUNT(*) AS n FROM web_recommendation_feedback');
    assert.equal(count.n, 0);
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await db.end();
  }
});
