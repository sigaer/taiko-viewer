import test from 'node:test';
import assert from 'node:assert/strict';
import { frozenGoalRule, sameGoalIntent } from '../utils/portfolioGoalIntent.ts';
import { evaluateGoal } from '../utils/goalEvaluation.ts';
import { fixture } from './fixtures/goalEvaluation.ts';
import { botSnapshot, botDetail } from './fixtures/portfolio.mjs';

const modules = botSnapshot().modules;
function outcome(rule, changes) {
  const { goal, observation } = fixture(rule.goalType, changes);
  return evaluateGoal({ ...goal, ...rule }, observation).outcome;
}
test('frozen PB needs its exact score and FLAG needs its rank', () => {
  const pb = botDetail(modules.pb[0]);
  pb.card.target = pb.lifecycle.threshold = 970300;
  const rule = frozenGoalRule(pb);
  assert.equal(outcome(rule, { high_score: 970299 }), 'active');
  assert.equal(outcome(rule, { high_score: 970300 }), 'completed');
  pb.card.target++;
  assert.equal(frozenGoalRule(pb), null);
  const flag = botDetail(modules.flag[0]);
  flag.lifecycle.threshold = flag.evidenceDetails.targetRank = 8;
  const rank = frozenGoalRule(flag);
  assert.equal(outcome(rank, { high_score: 1000000, best_score_rank: 7 }), 'active');
  assert.equal(outcome(rank, { best_score_rank: 8 }), 'completed');
});
test('frozen crowns use their own counter and practice has no inferred score threshold', () => {
  const crown = botDetail(modules.crown[0]);
  crown.card.kind = 'full_combo'; crown.lifecycle = { field: 'full_combo_cnt', threshold: 1 };
  const rule = frozenGoalRule(crown);
  assert.equal(outcome(rule, { clear_cnt: 1 }), 'active');
  assert.equal(outcome(rule, { dondaful_combo_cnt: 1 }), 'completed');
  const practice = frozenGoalRule(botDetail(modules.specialist[0]));
  assert.equal(practice.targetData.comparison, 'manual');
  assert.notEqual(outcome(practice, { high_score: 1000000 }), 'completed');
});
test('custom and frozen goals on the same chart are independently selectable', () => {
  const frozen = { songId: 1, difficultyType: 4, goalType: 'score-pb', sourceMode: 'recommended',
    portfolio: { batchId: 'batch', actionId: 'action' } };
  const custom = { ...frozen, sourceMode: 'custom' };
  assert.equal(sameGoalIntent(frozen, frozen), true);
  assert.equal(sameGoalIntent(frozen, custom), false);
  assert.equal(sameGoalIntent(custom, frozen), false);
  assert.equal(sameGoalIntent(custom, { ...custom, sourceMode: 'ordinary' }), true);
  assert.equal(sameGoalIntent(frozen, { ...frozen, portfolio: { batchId: 'next', actionId: 'action' } }), false);
});
test('a complete, verified Portfolio baseline can track a first play or first crown', () => {
  for (const [type, changes, expected] of [['played', {}, 'completed'], ['clear', {}, 'active'],
    ['clear', { full_combo_cnt: 1 }, 'completed'], ['df', { full_combo_cnt: 1 }, 'active']]) {
    const { goal, observation } = fixture(type, changes);
    const baseline = { ...goal.baseline, recordPresent: false, sourceCompleteness: 'complete' };
    const tracked = { ...goal, source: 'portfolio', baseline };
    assert.equal(evaluateGoal(tracked, observation).outcome, expected);
    assert.equal(evaluateGoal({ ...tracked, baseline: { ...baseline, sourceCompleteness: 'partial' } }, observation).outcome, 'inconclusive');
    assert.equal(evaluateGoal({ ...tracked, source: 'today-plan' }, observation).outcome, 'inconclusive');
  }
});
