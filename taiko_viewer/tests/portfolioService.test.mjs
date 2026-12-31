import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createApp, createRouter, toNodeListener, createError, getCookie } from 'h3';
import { createPortfolioService } from '../server/services/recommendation-portfolio/service.ts';
import { portfolioHandler } from '../server/services/recommendation-portfolio/http.ts';
import { decodeSnapshot, decodeDetail } from '../server/services/recommendation-portfolio/contract.ts';
import { PortfolioProviderError } from '../server/services/recommendation-portfolio/provider.ts';
import { portfolioFixture, botSnapshot, botDetail } from './fixtures/portfolio.mjs';
import { portfolioShortGoal } from '../utils/portfolioGoal.ts';

const code = (status, name) => e => e.statusCode === status && (!name || e.data?.code === name);
test('transferred contract preserves four groups, all sixteen action/chart identities, targets and order', async () => {
  const c = portfolioFixture(), result = await createPortfolioService(c.deps)(1);
  assert.deepEqual(Object.keys(result.modules), ['pb', 'flag', 'specialist', 'crown']);
  assert.deepEqual(Object.values(result.modules).map(a => a.length), [4, 4, 4, 4]);
  assert.equal(result.batchId, c.snapshot.batchId);
  for (const [module, cards] of Object.entries(result.modules)) for (const [index, card] of cards.entries()) {
    const raw = c.snapshot.modules[module][index];
    const { songId, course, ...rest } = card;
    assert.deepEqual(rest, raw);
    assert.equal(songId, Number(raw.chartId.split(':')[1]));
    assert.equal(course, Number(raw.chartId.split(':')[3]));
  }
  assert.equal(JSON.stringify(result).includes('candidatePool'), false);
  assert.deepEqual(c.calls, [{ identity: '7', action: undefined }]);
});

test('preference sheets preserve delivered order and open the fifth and sixth PB and flag goals', async () => {
  const c = portfolioFixture(), read = createPortfolioService(c.deps);
  const { pb, flag, specialist, crown } = c.snapshot.modules;
  for (const [group, donors] of [[pb, specialist], [flag, crown]]) {
    for (const donor of donors.splice(2)) {
      group.push({ ...group[0], actionId: donor.actionId, chartId: donor.chartId, title: donor.title,
        stars: donor.stars, difficulty: donor.difficulty });
    }
  }
  const result = await read(1);
  assert.deepEqual(Object.values(result.modules).map(cards => cards.length), [6, 6, 2, 2]);
  for (const [module, cards] of Object.entries(c.snapshot.modules)) {
    assert.deepEqual(result.modules[module].map(card => card.actionId), cards.map(card => card.actionId));
    for (const card of cards.slice(4)) {
      const detail = await read(1, { batchId: c.snapshot.batchId, actionId: card.actionId });
      assert.equal(detail.card.actionId, card.actionId);
      assert.equal(detail.card.target, card.target);
    }
  }
  const removed = pb.pop();
  await assert.rejects(read(1, { batchId: c.snapshot.batchId, actionId: removed.actionId }), code(404, 'ACTION_NOT_VISIBLE'));
});

test('compact PB goals keep exact target digits, and copy formatting never changes the frozen card', async () => {
  const c = portfolioFixture(), result = await createPortfolioService(c.deps)(1);
  for (const card of Object.values(result.modules).flat()) {
    const before = JSON.stringify(card);
    const goal = portfolioShortGoal(card, target => '稳定 ' + target);
    if (card.module === 'pb') assert.equal(goal, '稳定 ' + card.target.toLocaleString('zh-CN'));
    assert.equal(JSON.stringify(card), before);
  }
});

test('all sixteen detail reads stay tied to current visible cards and their module allowlist', async () => {
  const c = portfolioFixture(), read = createPortfolioService(c.deps);
  for (const card of Object.values(c.snapshot.modules).flat()) {
    const value = await read(1, { batchId: c.snapshot.batchId, actionId: card.actionId });
    assert.equal(value.card.chartId, card.chartId);
    assert.equal(value.card.actionId, card.actionId);
    assert.equal(value.sourcePublicationId, c.snapshot.sourcePublicationId);
    assert.deepEqual(value.evidenceDetails, botDetail(card).evidenceDetails);
  }
  assert.equal(c.calls.filter(call => call.action).length, 16);
  assert.equal(c.calls.every(call => call.identity === '7'), true);
});

test('unknown, hidden and previous-batch actions never fetch explanations', async () => {
  const c = portfolioFixture(), read = createPortfolioService(c.deps);
  await assert.rejects(read(1, { batchId: '0'.repeat(32), actionId: c.snapshot.modules.pb[0].actionId }), code(404, 'ACTION_NOT_VISIBLE'));
  await assert.rejects(read(1, { batchId: c.snapshot.batchId, actionId: '0'.repeat(64) }), code(404, 'ACTION_NOT_VISIBLE'));
  assert.equal(c.calls.some(call => call.action), false);
});

test('schema rejects extra player/raw/path fields, duplicate actions, wrong groups and cross-module evidence', () => {
  for (const mutate of [s => s.candidatePool = [], s => s.modules.pb[0].otherPlayer = '8',
    s => s.modules.pb.push(s.modules.pb[0]), s => s.modules.pb[1].actionId = s.modules.pb[0].actionId,
    s => s.modules.pb[0].module = 'crown']) {
    const raw = botSnapshot(); mutate(raw); assert.throws(() => decodeSnapshot(raw), code(502));
  }
  for (const field of ['raw', 'otherPlayer', 'path', 'personalResidual']) {
    const raw = botDetail(botSnapshot().modules.pb[0]); raw.evidenceDetails[field] = 'PRIVATE';
    assert.throws(() => decodeDetail(raw), code(502));
  }
  const wrong = botDetail(botSnapshot().modules.crown[0]); wrong.evidenceDetails.scoreCeiling = 1000000;
  assert.throws(() => decodeDetail(wrong), code(502));
});

test('Publication mismatch, absent Publication and sequence mismatch reject rather than fall back to V1', async () => {
  for (const mutate of [c => c.snapshot.sourcePublicationId = 'c'.repeat(32), c => c.publication = null,
    c => c.snapshot.sourceSequence++, c => c.publication.identity = '8']) {
    const c = portfolioFixture(); mutate(c);
    await assert.rejects(createPortfolioService(c.deps)(1), code(409, 'PUBLICATION_MISMATCH'));
  }
});

test('Publication or binding changes during either request fail closed, including same-account source changes', async () => {
  for (const mutate of [c => c.binding = { ...c.binding, id: 12 }, c => c.binding.taiko_id = '8',
    c => c.binding.source = 'manual', c => c.binding = null,
    c => c.publication.commitId = 'd'.repeat(32)]) {
    for (const details of [false, true]) {
      const c = portfolioFixture(); let calls = 0;
      c.afterProvider = () => { if (++calls === (details ? 2 : 1)) mutate(c); };
      await assert.rejects(createPortfolioService(c.deps)(1, details ? { batchId: c.snapshot.batchId, actionId: c.snapshot.modules.pb[0].actionId } : undefined), e => e.statusCode === 409);
    }
  }
});

test('rotation while an explanation is fetched rejects the old display', async () => {
  const c = portfolioFixture(), card = c.snapshot.modules.pb[0];
  c.afterProvider = action => { if (action) c.snapshot.modules.pb.shift(); };
  await assert.rejects(createPortfolioService(c.deps)(1, { batchId: c.snapshot.batchId, actionId: card.actionId }), code(409, 'PORTFOLIO_CHANGED'));
});

test('missing catalog/chart, changed course/stars, delisting and catalog races cannot substitute charts', async () => {
  for (const mutate of [c => c.catalog = [], c => c.catalog.shift(), c => c.catalog[0].level_4 = 10,
    c => c.catalog[0].shelf_status = 1, c => c.snapshot.modules.pb[0].chartId = 'song:1:course:5',
    c => c.afterCatalog = () => c.catalog[0].level_4 = 10]) {
    const c = portfolioFixture(); mutate(c);
    await assert.rejects(createPortfolioService(c.deps)(1), e => [409, 503].includes(e.statusCode));
  }
});

test('ura keeps course 5 separate from star 10 and legacy aliases cannot replace the requested song', async () => {
  const c = portfolioFixture(), card = c.snapshot.modules.crown[0];
  card.chartId = 'song:13:course:5'; card.difficulty = '里'; card.stars = 10;
  c.catalog.find(song => song.id === 13).level_5 = 10;
  const result = await createPortfolioService(c.deps)(1);
  assert.equal(result.modules.crown[0].course, 5);
  assert.equal(result.modules.crown[0].stars, 10);
  const alias = portfolioFixture(); alias.catalog.shift(); alias.catalog[0].legacy_ids = [1];
  await assert.rejects(createPortfolioService(alias.deps)(1), code(409, 'CATALOG_MISMATCH'));
});

test('an unrelated catalog or cohort revision never recomputes or changes a frozen target', async () => {
  const c = portfolioFixture(), read = createPortfolioService(c.deps), first = await read(1);
  c.catalog.push({ id: 100, song_name: 'New unrelated chart', level_4: 10, shelf_status: 0 });
  c.snapshot.cohortRevision = 'new-cohort';
  const second = await read(1);
  assert.notEqual(first.viewerCatalogRevision, second.viewerCatalogRevision);
  assert.deepEqual(first.modules, second.modules);
});

test('provider wait/missing/failure statuses are sanitized', async () => {
  for (const [state, status] of [['waiting', 409], ['missing', 404], ['unavailable', 503]]) {
    const c = portfolioFixture(); c.deps.provider = async () => { throw new PortfolioProviderError(state); };
    await assert.rejects(createPortfolioService(c.deps)(1), e => e.statusCode === status && !String(e).includes('Bearer'));
  }
});

test('real HTTP handler authenticates, derives identity on server, rejects browser taikoId and forbids mutations', async () => {
  const c = portfolioFixture(), read = createPortfolioService(c.deps);
  const requireUser = async event => {
    const id = Number(getCookie(event, 'session'));
    if (![1, 2].includes(id)) throw createError({ statusCode: 401, statusMessage: 'authentication-required' });
    return { id };
  };
  const app = createApp(), router = createRouter(), path = '/api/account/recommendation/portfolio';
  router.get(path, portfolioHandler({ requireUser, read }));
  router.get(path + '/:batchId/actions/:actionId', portfolioHandler({ requireUser, read }, true));
  app.use(router);
  const server = createServer(toNodeListener(app));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const request = (url = path, session = 1, options = {}) => fetch(base + url, { ...options, headers: { Cookie: 'session=' + session } });
    assert.equal((await request(path, 0)).status, 401);
    assert.equal(c.calls.length, 0);
    for (const query of ['?taikoId=8', '?userId=2', '?bindingId=22']) assert.equal((await request(path + query)).status, 400);
    assert.equal(c.calls.length, 0);
    const success = await request();
    assert.equal(success.status, 200);
    assert.equal(success.headers.get('cache-control'), 'private, no-store');
    assert.equal(success.headers.get('vary'), 'Cookie');
    assert.equal((await success.json()).profileId, '11');
    assert.equal((await request(path, 2)).status, 409);
    for (const method of ['POST', 'PUT', 'DELETE']) assert.notEqual((await request(path, 1, { method })).status, 200);
    assert.equal((await request(path + '/bad/actions/bad')).status, 400);
    const detail = await request(path + '/' + c.snapshot.batchId + '/actions/' + c.snapshot.modules.pb[0].actionId);
    assert.equal(detail.status, 200);
    const text = await detail.text();
    assert.equal(text.includes('Bearer'), false);
    assert.equal(text.includes('candidatePool'), false);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test('v2 checks frozen evidence scope against current snapshot before and after the detail read', async () => {
  for (const change of [
    d => d.batchId = 'c'.repeat(32), d => d.card.actionId = 'd'.repeat(64), d => d.card.chartId = 'song:52:course:4',
    d => d.sourcePublicationId = 'e'.repeat(32), d => d.fingerprint = 'f'.repeat(64),
    d => d.evidenceRevision.catalogRevision = 'other', d => d.evidenceRevision.cohortRevision = 'newer'
  ]) {
    const c = portfolioFixture();
    const card = c.snapshot.modules.pb[0], read = c.deps.provider;
    c.deps.provider = async (...args) => { const result = await read(...args); if (args[1]) change(result); return result; };
    await assert.rejects(createPortfolioService(c.deps)(1, {batchId:c.snapshot.batchId,actionId:card.actionId}), code(409));
  }
  const c = portfolioFixture(), card = c.snapshot.modules.pb[0];
  c.afterProvider = action => { if (action) c.snapshot.cohortRevision = 'other'; };
  await assert.rejects(createPortfolioService(c.deps)(1,{batchId:c.snapshot.batchId,actionId:card.actionId}), code(409));
});

test('rejects legacy details, undisclosed statistics, invalid source and module leakage', () => {
  const card = botSnapshot().modules.pb[0];
  for (const change of [d => d.schemaVersion = 1, d => d.facts.cohort.value.accounts = ['private'],
    d => d.facts.cohort.status = 'insufficient_sample', d => d.facts.cohort.value.players = 4, d => d.facts.cohort.value.q25 = 999999,
    d => d.facts.personalResidual.source = 'tja_parser', d => delete d.facts.pbEstimate,
    d => d.facts.noteCount = d.facts.pbEstimate]) {
    const detail = botDetail(card); change(detail);
    assert.throws(() => decodeDetail(detail), code(502));
  }
});

test('module evidence must describe the same frozen goal as its card', () => {
  const snapshot = botSnapshot();
  const flag = botDetail(snapshot.modules.flag[0]); flag.evidenceDetails.scoreline++;
  const crown = botDetail(snapshot.modules.crown[0]); crown.facts.nextCrown.value = 'dondaful_combo';
  const specialist = botDetail(snapshot.modules.specialist[0]); specialist.evidenceDetails.dimension = 'speed';
  for (const detail of [flag,crown,specialist]) assert.throws(() => decodeDetail(detail),code(502));
});

test('Hiroba portfolio translates the snapshot and detail after matching the exact regional chart', async () => {
  const c = portfolioFixture(), read = createPortfolioService(c.deps);
  c.binding.source = 'hiroba';
  for (const [index, song] of c.catalog.entries()) {
    song.shelf_status = 1;
    song.song_name_jp = '楽曲' + song.id;
    song.arcade_availability = { overseas: {
      source: 'https://taiko.wiki/api/song', snapshot_sha256: 'a'.repeat(64), freshness: 'live', status: 'available_candidate',
      matches: [{ accepted: true, isDeleted: 0, isAsiaBanned: 0, isKrBanned: index === 0 ? 1 : 0 }],
      levels: Object.fromEntries(Object.entries(song).filter(([key]) => key.startsWith('level_')).map(([key, star]) => [key.at(-1), star]))
    } };
  }
  const prefs = { locale: 'ja', region: 'jp' };
  const jp = await read(1, undefined, prefs);
  const first = jp.modules.pb[0];
  assert.equal(first.title, '楽曲' + first.songId);
  const result = await read(1, { batchId: jp.batchId, actionId: first.actionId }, prefs);
  assert.deepEqual(result.card, first);
  const zh = await read(1, undefined, { locale: 'zh', region: 'asia' });
  assert.equal(zh.modules.pb[0].title, c.snapshot.modules.pb[0].title);
  await assert.rejects(read(1, undefined, { ...prefs, region: 'kr' }), code(409, 'CATALOG_MISMATCH'));
});
