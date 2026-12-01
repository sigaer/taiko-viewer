import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { botSnapshot } from './fixtures/portfolio.mjs';
import { resolve } from 'node:path';
import { observe, type Observation } from '../server/services/recommendation-feedback/outcome.ts';
import { researchReview } from '../server/services/recommendation-feedback/review.ts';
import { parseCommand, nextState } from '../server/services/recommendation-feedback/command.ts';
import { exactRecords, measureAbility } from '../server/services/recommendation-feedback/ability.ts';
import type { SavedFeedback } from '../types/recommendation-feedback.ts';
import type { V2ConstantsItem } from '../types/content.ts';

const baselineAt = '2026-10-01T10:00:00Z',
  later = '2026-10-08T11:00:00Z';
function fixture(module: string, position = 0) {
  const detail = JSON.parse(
    readFileSync(
      new URL(
        '../server/services/recommendation-portfolio/contracts/r23/' + module + '.example.json',
        import.meta.url
      ),
      'utf8'
    )
  );
  detail.card = botSnapshot().modules[module][position];
  const saved: SavedFeedback = {
    frozen: {
      detail,
      actionDigest: 'private-digest',
      sourceSequence: 24,
      viewerCatalogRevision: 'catalog',
      scoreCatalogRevision: 'chart-version',
      source: 'native',
      baselineAt,
      generatedAt: baselineAt,
      ability: null
    },
    feedbackId: 'private-id-' + detail.card.actionId,
    createdAt: baselineAt,
    revision: 1,
    feedbackStatus: 'ADJUST',
    reasonCodes: ['TARGET_TOO_HIGH'],
    attemptStatus: 'TRIED',
    triedAt: baselineAt,
    trainingCompleted: null,
    updatedAt: baselineAt
  };
  const pub: Observation = {
    id: 'b'.repeat(32),
    sequence: 25,
    observedAt: later,
    source: 'native',
    scoreCatalogRevision: 'chart-version',
    catalogRevision: 'catalog',
    records: new Map(),
    ability: null
  };
  const song_no = Number(detail.card.chartId.split(':')[1]);
  const record = (data: Record<string, unknown>) => {
    pub.records = exactRecords([{ song_no, level: 4, ...data }]);
  };
  return { saved, pub, detail, record };
}

test('evaluation, attempts and completion are independent, strict enums and CAS', () => {
  const base = { revision: 0, context: '0'.repeat(64), idempotencyKey: 'qa-command-00001' };
  const command = parseCommand('feedback', { ...base, feedbackStatus: 'ACCEPT' });
  const state = nextState(undefined, command, baselineAt);
  assert.equal(state.attemptStatus, 'UNREPORTED');
  const attempt = parseCommand('attempt', {
    ...base,
    revision: 1,
    attemptStatus: 'TRIED',
    trainingCompleted: false
  });
  assert.equal(nextState(state, attempt, later).feedbackStatus, 'ACCEPT');
  assert.throws(() => nextState(state, command, later));
  for (const extra of [
    { userId: 1 },
    { taikoId: 1 },
    { sourcePublicationId: 'x' },
    { feedbackStatus: 'BAD' },
    { reasonCodes: ['OTHER'] }
  ])
    assert.throws(() => parseCommand('feedback', { ...base, feedbackStatus: 'ACCEPT', ...extra }));
  assert.throws(() =>
    parseCommand('feedback', { ...base, feedbackStatus: 'ADJUST', reasonCodes: 'private text' })
  );
  assert.throws(() =>
    parseCommand('attempt', { ...base, attemptStatus: 'NOT_TRIED', trainingCompleted: true })
  );
});

test('PB exact chart, unchanged, missing, reset and both thresholds', () => {
  const { saved, pub, detail, record } = fixture('pb');
  for (const [score, status] of [
    [900000, 'NO_PROGRESS_OBSERVED'],
    [905000, 'PROGRESS_OBSERVED'],
    [911000, 'TARGET_REACHED'],
    [922000, 'CHALLENGE_REACHED']
  ] as const) {
    record({ high_score: score });
    const result = observe(saved, pub);
    assert.equal(result.status, status);
    assert.equal(result.facts.gain, score - 900000);
  }
  for (const raw of [null, undefined, '', false, ' ']) {
    record({ high_score: raw });
    assert.equal(observe(saved, pub).valid, false);
  }
  record({ high_score: 920000, level: 5 });
  assert.equal(observe(saved, pub).valid, false);
  record({ high_score: 899000 });
  assert.equal(observe(saved, pub).status, 'SOURCE_CHANGED');
  for (const change of [
    { source: 'import' },
    { catalogRevision: 'new' },
    { scoreCatalogRevision: 'new' },
    { sequence: 23 }
  ])
    assert.equal(observe(saved, { ...pub, ...change }).status, 'SOURCE_CHANGED');
  assert.equal(
    observe(saved, { ...pub, id: detail.sourcePublicationId, sequence: 24 }).status,
    'ATTEMPT_REPORTED'
  );
  assert.equal(observe({ ...saved, attemptStatus: 'NOT_TRIED' }, null).status, 'NOT_EVALUABLE');
  assert.equal(detail.card.target, 910000);
});

test('FLAG score crossing is measured separately from the reported official badge', () => {
  const { saved, pub, record } = fixture('flag');
  record({ best_score_rank: 6, high_score: 910001 });
  assert.deepEqual(observe(saved, pub).facts, {
    beforeRank: 6,
    rank: 6,
    badgeUp: false,
    targetBadge: false,
    crossedLine: true,
    score: 910001
  });
  record({ best_score_rank: 7, high_score: null });
  assert.equal(observe(saved, pub).status, 'TARGET_REACHED');
  record({ best_score_rank: 5 });
  assert.equal(observe(saved, pub).status, 'SOURCE_CHANGED');
});

test('crown tracks cumulative counters only, including FC to DF and unknown evidence', () => {
  const { saved, pub, detail, record } = fixture('crown');
  record({ clear_cnt: 2, full_combo_cnt: 1, dondaful_combo_cnt: 0 });
  assert.equal(observe(saved, pub).facts.crown, 'full_combo');
  detail.facts.attained.value = 'full_combo';
  detail.card.kind = 'dondaful_combo';
  record({ clear_cnt: 0, full_combo_cnt: 0, dondaful_combo_cnt: 1 });
  assert.equal(observe(saved, pub).status, 'TARGET_REACHED');
  record({ clear_cnt: 1, full_combo_cnt: 1, ng_cnt: 0, ok_cnt: 0 });
  assert.equal(observe(saved, pub).valid, false);
  detail.facts.attained.value = null;
  assert.equal(observe(saved, pub).valid, false);
});

function abilities() {
  const charts: V2ConstantsItem[] = Array.from({ length: 20 }, (_, i) => ({
    id: i + 1,
    songName: 'fixture',
    difficulty: 'oni',
    totalNotes: 100,
    mainConstant: 9,
    subConstant1: 8,
    subConstant2: 10,
    stamina: 8,
    handspeed: 9,
    burst: 9,
    rhythm: 9,
    complex: 8
  }));
  const scores = (ok: number) =>
    exactRecords(charts.map((c) => ({ song_no: c.id, level: 4, good_cnt: 100 - ok, ng_cnt: 0, ok_cnt: ok })));
  return {
    charts,
    scores,
    first: measureAbility(charts, scores(10)),
    last: measureAbility(charts, scores(3))
  };
}
test('Specialist observes six player-level axes only with comparable model and coverage', () => {
  const { saved, pub } = fixture('specialist');
  const { first, last, charts, scores } = abilities();
  assert.equal(measureAbility(charts.slice(1), scores(3)), null);
  saved.frozen.ability = first;
  pub.ability = last;
  const result = observe(saved, pub);
  assert.equal(result.status, 'PROGRESS_OBSERVED');
  assert.equal(Object.keys(result.facts.axes!).length, 6);
  assert.ok(result.facts.dimensionDelta! > 0);
  assert.equal(saved.trainingCompleted, null);
  assert.equal(
    observe(saved, { ...pub, ability: { ...last!, revision: 'changed' } }).status,
    'SOURCE_CHANGED'
  );
  assert.equal(observe(saved, { ...pub, ability: null }).status, 'INSUFFICIENT_DATA');
});

test('versioned research export counts each action once, keeps missing out of rates, exports only aggregate data', () => {
  const rows = ['pb', 'pb', 'pb', 'flag', 'crown', 'specialist'].map((m, i) => {
    const { saved, pub, record } = fixture(m, m === 'pb' ? i : 0);
    if (i === 0) {
      record({ high_score: 921500 });
      saved.feedbackStatus = 'ACCEPT';
      saved.reasonCodes = [];
    }
    if (i === 1) {
      record({ high_score: 900000 });
      saved.feedbackStatus = 'REJECT';
      saved.attemptStatus = 'NOT_TRIED';
      saved.triedAt = null;
    }
    if (m === 'flag') record({ high_score: 918000, best_score_rank: 7 });
    if (m === 'crown') record({ clear_cnt: 3, full_combo_cnt: 1, dondaful_combo_cnt: 0 });
    if (m === 'specialist') {
      const { first, last } = abilities();
      saved.frozen.ability = first;
      pub.ability = last;
      saved.trainingCompleted = true;
    }
    return { saved, outcome: observe(saved, pub) };
  });
  assert.equal(new Set(rows.map(r => r.saved.feedbackId)).size, rows.length);
  const result = researchReview(rows, later),
    pb = result.modules[0];
  assert.equal(pb.effects.medianGain!.value, 10750);
  assert.equal(pb.effects.meanGain!.value, 10750);
  assert.equal(pb.effects.stableRate!.value, 0.5);
  assert.equal(pb.effects.stableRate!.missing, 1);
  assert.equal(pb.reviewedAcceptanceRate.value, 1 / 3);
  assert.equal(pb.attemptedWithObservation.value, 1);
  assert.equal(pb.attemptedWithObservation.missing, 1);
  const serialized = JSON.stringify(result, null, 2);
  for (const field of [
    'actionId',
    'chartId',
    'private-id',
    'private-digest',
    '921500',
    '900000',
    'taikoId',
    'feedbackId',
    'sourcePublicationId'
  ])
    assert.ok(!serialized.includes(field));
  if (process.env.QA_EVIDENCE_DIR)
    writeFileSync(resolve(process.env.QA_EVIDENCE_DIR, 'synthetic-review-v1.json'), serialized + '\n');
});
