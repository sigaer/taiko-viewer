import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { hasLegacyScoreEvidence } from '@sakura-taiko/contract';
import { createError } from 'h3';
import { accountRegion } from '../utils/arcadeRegion.ts';
import { assertBindingIdentity, captureBindingIdentity } from '../server/internal/account/binding-identity.ts';
import { buildPlayerGrowthState, GROWTH_DIMENSION_ORDER } from '../utils/playerGrowth.ts';
import { GROWTH_ALGORITHM_VERSION, GROWTH_MEASUREMENT_VERSION } from '../server/services/growth-history/constants.ts';

// Use the actual service with a current-only reader. Any attempt to fetch
// history in the first paint path is an error.
const source = await readFile(new URL('../server/services/account/home-summary.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source.replace(/^import .*;$/gm, ''), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
}).outputText;

function setup({ songs = [{ high_score: 950000 }], hit = true, fail = false } = {}) {
  let binding = { id: 7, taiko_id: 'fixture', source: 'wahlap' };
  const dimensions = GROWTH_DIMENSION_ORDER.map((key, i) => ({ key, value: 10 - i / 10 }));
  const point = { rating: 10.39, dimensions: Object.fromEntries(dimensions.map(d => [d.key, d.value])), sampleCount: 80 };
  const calls = [];
  const env = {
    exports: {}, accountRegion, createError, hasLegacyScoreEvidence, captureBindingIdentity, assertBindingIdentity,
    buildPlayerGrowthState, GROWTH_DIMENSION_ORDER, GROWTH_ALGORITHM_VERSION, GROWTH_MEASUREMENT_VERSION,
    getCurrentBindingRow: async () => binding,
    withDomainScoreRead: async (id, task) => task(),
    getDomainScoreReader: () => ({ currentExists: async () => !!songs, readCurrent: async () => ({ current: { songs }, revision: 'r1' }) }),
    getGrowthModelRevision: async () => 'model-a',
    currentPoint: async (...args) => { calls.push(args); return hit ? point : null; },
    computeGrowth: () => {
      calls.push('compute');
      if (fail) throw Error('worker unavailable');
      return { result: Promise.resolve({ playerState: { dimensions, overallRating: point.rating, sampleCount: point.sampleCount } }) };
    }
  };
  new Function(...Object.keys(env), js)(...Object.values(env));
  return { calls, read: () => env.exports.getHomeSummary(9), switchProfile: () => { binding = { ...binding, id: 8 }; } };
}

test('exact measurement and fresh computation yield identical rating and six skills without replay', async () => {
  const cached = setup(), cold = setup({ hit: false });
  const result = await cached.read();
  assert.equal(result.playerState.overallRating, 10.39);
  assert.equal(result.playerState.skills.length, 6);
  assert.deepEqual(cached.calls, [[9, 7, 'r1', 'model-a', GROWTH_MEASUREMENT_VERSION, GROWTH_ALGORITHM_VERSION]]);
  assert.deepEqual(await cold.read(), result);
  assert.equal(cold.calls.at(-1), 'compute');
});

test('unplayed charts never start a computation and worker errors keep the signed-in home', async () => {
  for (const songs of [null, [], [{ high_score: 0 }]]) {
    const fixture = setup({ songs });
    assert.equal((await fixture.read()).hasScores, false);
    assert.equal(fixture.calls.length, 0);
  }
  assert.deepEqual(await setup({ hit: false, fail: true }).read(), { profileId: '7', hasScores: true, playerState: null });
});

test('a switch in the middle of the read discards the old rating', async () => {
  const fixture = setup();
  const pending = fixture.read();
  fixture.switchProfile();
  await assert.rejects(pending, { statusCode: 409 });
});
