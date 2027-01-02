import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const canonical = (value) =>
  value === null || typeof value !== 'object'
    ? JSON.stringify(value)
    : Array.isArray(value)
      ? '[' + value.map(canonical).join(',') + ']'
      : '{' +
        Object.keys(value)
          .sort()
          .map((k) => JSON.stringify(k) + ':' + canonical(value[k]))
          .join(',') +
        '}';

// Native-format synthetic fixtures only. No imported provenance is modified.
function fixture(source, score, time) {
  const iso = new Date(time + 8 * 3600 * 1000).toISOString().slice(0, 23);
  const [day, clock, ms] = iso.replaceAll('-', '').replaceAll(':', '').split(/[T.]/);
  const row = {
    profile: { userid: source },
    achievement: {},
    songs: [{ song_no: 1001, level: 3, high_score: score }],
    _meta: {
      source: 'wahlap',
      source_account: source,
      schema_version: 2,
      full: true,
      merge_topology: [],
      ts: day + '_' + clock + '_' + ms + '000',
      synced_at: iso + '+08:00',
    },
  };
  row._meta.content_sha256 = hash(canonical(row));
  return row;
}

export async function verifyProduct(db, source, shared) {
  const { getSongCatalog } = await import('../server/services/content/songs.ts');
  const { readGoalSnapshot } = await import('../server/services/goals/snapshot.ts');
  const { previewRecommendationGoal, signRecommendation, recommendationInputRevision } = await import(
    '../server/services/goals/recommendation.ts'
  );
  const { writePlayerGoal } = await import('../server/services/goals/service.ts');
  const { evaluateActiveGoalForBinding } = await import('../server/services/goals/evaluation.ts');
  const { readRecentCompletedGoal } = await import('../server/services/goals/evaluation-store.ts');
  const { loadGoalFacts } = await import('../server/services/growth-history/goals.ts');
  const measurements = await import('../server/services/growth-history/measurements.ts');
  const { getGrowthModelRevision } = await import('../server/services/growth-history/model-revision.ts');
  const modelRevision = await getGrowthModelRevision();
  const start = Date.now();
  const from = new Date(start - 3 * 86400000).toISOString(),
    to = new Date(start + 86400000).toISOString();
  const initial = fixture(source, 450000, start - 60000);
  await shared.writeUserdataWithHistory(source, initial, 'wahlap');
  assert.equal((await readGoalSnapshot(source)).provenance, null);
  const baseline = await readGoalSnapshot(source, true);
  assert.equal(baseline.provenance?.contentHash, initial._meta.content_sha256);
  assert.notEqual(baseline.revision, initial._meta.content_sha256);
  const receipt = {
    userId: 42,
    profileId: '88',
    account: source,
    source: 'wahlap',
    songId: 1001,
    difficultyType: 3,
    basis: 'rating',
    rank: 1,
    revision: baseline.revision,
    inputs: await recommendationInputRevision(await getSongCatalog()),
    generatedAt: new Date().toISOString(),
    expires: Date.now() + 60000,
  };
  const token = signRecommendation(receipt);
  const offer = await previewRecommendationGoal(42, token);
  assert.ok(offer.goalOptions.includes('score-pb'));
  const create = {
    profileId: '88',
    songId: 1001,
    difficultyType: 3,
    goalType: 'score-pb',
    scoreRevision: baseline.revision,
    expectedActiveGoalId: null,
    source: 'ordinary-recommendation',
    recommendationToken: token,
  };
  const [a, b] = await Promise.all([writePlayerGoal(42, create), writePlayerGoal(42, create)]);
  assert.equal(a.activeGoal.id, b.activeGoal.id);
  const expected = { profileId: '88', expectedActiveGoalId: a.activeGoal.id };
  await assert.rejects(
    writePlayerGoal(42, { ...expected, expectedActiveGoalId: '999999' }, true),
    (e) => e.statusCode === 409,
  );
  assert.equal((await evaluateActiveGoalForBinding(42, expected)).outcome, 'inconclusive');
  assert.equal((await writePlayerGoal(42, expected, true)).activeGoal, null);
  const next = await writePlayerGoal(42, create);
  assert.notEqual(next.activeGoal.id, a.activeGoal.id);
  const final = { profileId: '88', expectedActiveGoalId: next.activeGoal.id };
  const edited = fixture(source, 450000, Date.now());
  edited.songs[0].high_score = 500000;
  await shared.writeUserdataWithHistory(source, edited, 'wahlap');
  assert.equal((await readGoalSnapshot(source, true)).provenance, null);
  assert.equal((await evaluateActiveGoalForBinding(42, final)).outcome, 'inconclusive');
  await shared.writeUserdataWithHistory(source, fixture(source, 500000, Date.now()), 'wahlap');
  const result = await evaluateActiveGoalForBinding(42, final);
  assert.equal(result.outcome, 'completed');
  assert.equal(result.recentCompletedGoal.completionEvidence.result.delta, 50000);
  assert.deepEqual(await evaluateActiveGoalForBinding(42, final), result);
  assert.equal((await readRecentCompletedGoal(db.productStore(), 42, 88)).id, final.expectedActiveGoalId);
  assert.equal((await loadGoalFacts(db.productStore(), 42, 88, from, to)).length, 1);
  const point = {
    userId: 42,
    bindingId: 88,
    scoreRevision: baseline.revision,
    capturedAt: new Date(start).toISOString(),
    modelRevision,
    playerState: {
      dataSufficiency: 'limited',
      skills: [{ key: 'speed', value: 3.5 }],
      overallRating: 6.6,
      sampleCount: 3,
    },
  };
  const save = (p) => measurements.upsertGrowthMeasurement(db.productStore(), p);
  const concurrent = await Promise.all(Array.from({ length: 6 }, () => save(point)));
  assert.equal(concurrent.filter((r) => r.created).length, 1);
  const past = { ...point, capturedAt: new Date(start - 86400000).toISOString(), scoreRevision: hash('past') };
  assert.equal((await save(past)).created, true);
  assert.equal((await save({ ...past, scoreRevision: hash('late') })).created, false);
  await assert.rejects(save({ ...point, bindingId: 87 }));
  await assert.rejects(save({ ...point, userId: 43 }));
  assert.equal((await save(point)).created, false);
  const daily = await measurements.readDailyGrowthMeasurements(db.productStore(), 42, 88, from, to);
  assert.equal(daily.length, 2);
  assert.equal(daily[1].dimensions.speed, 3.5);
  const { GROWTH_ALGORITHM_VERSION } = await import('../server/services/growth-history/constants.ts');
  assert.equal(daily[1].algorithmVersion, GROWTH_ALGORITHM_VERSION);
  assert.equal(daily[1].ownerId, String(point.userId));
  assert.equal(daily[1].bindingId, String(point.bindingId));
  assert.equal(daily[1].scoreRevision, point.scoreRevision);
  assert.equal(
    (await measurements.readGrowthMeasurementCoverage(db.productStore(), 42, 88)).measurementDays,
    2,
  );
  const { getGrowthHistory } = await import('../server/services/growth-history/service.ts');
  const { resolveGrowthHistoryRange } = await import('../server/services/growth-history/range.ts');
  const history = await getGrowthHistory(42, resolveGrowthHistoryRange({ days: 3 }), {
    includeDailyAbilityArchive: true,
  });
  assert.equal(history.profileId, '88');
  assert.ok(history.coverage.scoreHistoryFrom);
  assert.ok(history.measurements.length >= 2);
  assert.ok(history.facts.length > 0);
}
