import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, settle } from './fixtures/homeStateHarness.mjs';
import { createPortfolioService } from '../server/services/recommendation-portfolio/service.ts';
import { portfolioFixture } from './fixtures/portfolio.mjs';

const path = '/api/account/recommendation/portfolio';
async function viewerSnapshot() {
  const c = portfolioFixture();
  return { ...await createPortfolioService(c.deps)(1), profileId: '1' };
}
test('real shared composable discards account/binding/sync races and aborts old details', () => fixture(async f => {
  await f.home.resolve();
  f.controlled.add(path);
  const { useRecommendationPortfolio } = await f.load('composables/useRecommendationPortfolio.ts');
  const owner = f.attach(useRecommendationPortfolio), model = owner.model;
  let request = f.requests.shift();
  assert.equal(request.path, path);
  const original = await viewerSnapshot();
  request.resolve(original); await settle();
  assert.equal(model.snapshot.value.batchId, original.batchId);
  const card = model.snapshot.value.modules.pb[0];
  const detailPath = path + '/' + original.batchId + '/actions/' + card.actionId;
  f.controlled.add(detailPath);
  const expanded = model.toggle(card), pending = f.requests.shift();
  assert.equal(pending.path, detailPath);
  f.states.get('account-binding-generation').value++;
  assert.equal(pending.options.signal.aborted, true);
  assert.equal(model.snapshot.value, null);
  assert.equal(model.detail.value, null);
  pending.resolve({ ...original, card }); await expanded;
  assert.equal(model.detail.value, null);
  request = f.requests.shift(); request.resolve(original); await settle();
  assert.equal(model.state.value, 'ready');
  const first = model.load(true), old = f.requests.shift();
  const second = model.load(true), fresh = f.requests.shift();
  assert.equal(old.options.signal.aborted, true);
  fresh.resolve({ ...original, batchId: 'c'.repeat(32) }); await second;
  old.resolve(original); await first;
  assert.equal(model.snapshot.value.batchId, 'c'.repeat(32));
  f.states.get('account-user').value = { id: 2 };
  assert.equal(model.snapshot.value, null);
  f.requests.shift().reject({ statusCode: 409, data: { data: { state: 'waiting' } } }); await settle();
  assert.equal(model.state.value, 'waiting');
  assert.equal(model.snapshot.value, null);
  f.states.get('account-user').value = { id: 1 };
  request = f.requests.shift(); request.resolve(original); await settle();
  assert.equal(model.state.value, 'ready');
  f.states.get('account-home-generation').value++;
  request = f.requests.shift();
  assert.equal(model.snapshot.value, null, 'sync invalidation hides old Publication immediately');
  owner.close();
  assert.equal(request.options.signal.aborted, true);
  request.resolve(original); await settle();
  assert.equal(model.snapshot.value, null);
}));

test('home and tool share one batch; overlapping consumers preserve a live request', () => fixture(async f => {
  await f.home.resolve(); f.controlled.add(path);
  const { useRecommendationPortfolio } = await f.load('composables/useRecommendationPortfolio.ts');
  const home = f.attach(useRecommendationPortfolio), request = f.requests.shift();
  const tool = f.attach(useRecommendationPortfolio);
  assert.equal(f.requests.length, 0, 'one current read is shared');
  home.close();
  assert.equal(request.options.signal.aborted, false, 'tool still owns a read subscription');
  const original = await viewerSnapshot(); request.resolve(original); await settle();
  assert.deepEqual(tool.model.snapshot.value.modules, original.modules);
  assert.equal(tool.model.state.value, 'ready');
  const action = tool.model.snapshot.value.modules.pb[0];
  const details = path + '/' + original.batchId + '/actions/' + action.actionId;
  f.controlled.add(details);
  const task = tool.model.toggle(action), pending = f.requests.shift();
  pending.reject({ statusCode: 404, data: { data: { state: 'changed' } } }); await task;
  assert.equal(tool.model.state.value, 'changed');
  assert.equal(tool.model.snapshot.value, null);
  assert.equal(tool.model.expandedAction.value, null);
}));

test('late v1 or wrong evidence revision cannot populate expanded state', () => fixture(async f => {
  await f.home.resolve(); f.controlled.add(path);
  const { useRecommendationPortfolio } = await f.load('composables/useRecommendationPortfolio.ts');
  const owner = f.attach(useRecommendationPortfolio), model = owner.model;
  const snapshot = await viewerSnapshot(), card = snapshot.modules.pb[0];
  const url = path + '/' + snapshot.batchId + '/actions/' + card.actionId;
  f.controlled.add(url);
  for (const invalid of [{schemaVersion:1}, {schemaVersion:2,evidenceRevision:{format:1,catalogRevision:'wrong'}}]) {
    f.requests.shift().resolve(snapshot); await settle();
    const open = model.toggle(card);
    f.requests.shift().resolve({...snapshot,card,...invalid}); await open;
    assert.equal(model.detail.value,null);
    assert.equal(model.state.value,'changed');
    void model.load(true);
  }
  owner.close();
}));
