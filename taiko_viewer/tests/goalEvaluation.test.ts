import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateGoal, type GoalObservation } from '../utils/goalEvaluation.ts';
import { goalBaseline } from '../utils/playerGoal.ts';
import type { GoalType } from '../types/player-goal.ts';
import { objectReader } from '../server/infrastructure/da2/publication.ts';
import { verifiedGoalProvenance } from '../server/services/goals/provenance.ts';
import { createHash } from 'node:crypto';
import { record, fixture } from './fixtures/goalEvaluation.ts';
for(const [type,changes] of [['score-pb',{high_score:900001}],['ng-reduced',{ng_cnt:4,good_cnt:594}],['clear',{clear_cnt:1}],['clear',{full_combo_cnt:1}],['clear',{dondaful_combo_cnt:1}],['fc',{full_combo_cnt:1}],['fc',{dondaful_combo_cnt:1}],['df',{dondaful_combo_cnt:1}],['rank-upgrade',{best_score_rank:7}]] as [GoalType,Record<string,unknown>][])test(`replay ${type} ${JSON.stringify(changes)}`,()=>{const {goal,observation}=fixture(type,changes);assert.equal(evaluateGoal(goal,observation).outcome,'completed');assert.deepEqual(evaluateGoal(goal,observation),evaluateGoal(goal,observation))});
for(const type of ['score-pb','ng-reduced','clear','fc','df','rank-upgrade'] as GoalType[])test(`unchanged ${type}`,()=>{const {goal,observation}=fixture(type);assert.equal(evaluateGoal(goal,observation).outcome,'active')});
for(const [name,changes] of [['missing',{high_score:undefined}],['regression',{high_score:899999}],['judgement missing',{ng_cnt:null}],['note count',{ng_cnt:4}],['invalid rank',{best_score_rank:9}]] as [string,Record<string,unknown>][])test(name,()=>{const type=name.includes('rank')?'rank-upgrade':name.includes('judgement')||name.includes('note')?'ng-reduced':'score-pb';const {goal,observation}=fixture(type,changes);assert.equal(evaluateGoal(goal,observation).outcome,'inconclusive')});
for(const key of ['ownerId','profileId','songId','difficultyType','revision','provenance','capturedAt'])test(`boundary ${key}`,()=>{const {goal,observation}=fixture('score-pb',{high_score:900001});(observation as any)[key]=key==='revision'?goal.baseline.sourceRevision:key==='provenance'?null:key==='capturedAt'?'2020-01-01':999;assert.equal(evaluateGoal(goal,observation).outcome,'inconclusive')});
for(const key of ['source','account','topology','marker','observedAt','contentHash'])test(`provenance ${key}`,()=>{const {goal,observation}=fixture('score-pb',{high_score:900001});(observation.provenance as any)[key]=key==='source'?'hiroba':key==='observedAt'?'2020-01-01':key==='marker'?'20200101_000000_000000':key==='contentHash'?goal.baseline.provenance!.contentHash:'wrong';assert.equal(evaluateGoal(goal,observation).outcome,'inconclusive')});
test('rank 7 to 8 and one observation multiple achievements',()=>{const {goal,observation}=fixture('rank-upgrade',{best_score_rank:8,high_score:1000000,good_cnt:598,ng_cnt:0,dondaful_combo_cnt:1});goal.baseline.bestScoreRank=7;assert.equal(evaluateGoal(goal,observation).result?.after,8)});

const fingerprint = (bytes: string) => createHash('sha256').update(bytes).digest('hex');

test('only a native receipt for these projected bytes may verify a goal', async () => {
  const raw = await readFile(new URL('./fixtures/goalAuthoritative.json', import.meta.url), 'utf8');
  const current = JSON.parse(raw);
  const snapshot = { current, revision: fingerprint(raw) };
  const proof = { revision: snapshot.revision, contentSha256: current._meta.content_sha256 };
  const verified = verifiedGoalProvenance(snapshot, '12345678', proof);
  assert.equal(verified?.contentHash, current._meta.content_sha256);
  assert.equal(verified?.observedAt, '2026-09-19T00:00:00.000Z');
  assert.equal(verifiedGoalProvenance(snapshot, '12345678', null), null);
  assert.equal(verifiedGoalProvenance(snapshot, '12345679', proof), null);
  assert.equal(verifiedGoalProvenance(snapshot, '12345678', { ...proof, contentSha256: '0'.repeat(64) }), null);
  const edited = structuredClone(current);
  edited.songs[0].high_score = 999999;
  assert.equal(verifiedGoalProvenance({ current: edited, revision: fingerprint(JSON.stringify(edited)) }, '12345678', proof), null);
  for (const invalid of [
    { imported_via: 'kinoko-history' }, { importedVia: 'import' }, { full: false }, { source: 'manual' },
    { source_account: '12345679' }, { merge_topology: ['12345679'] }, { synced_at: '2000-01-01T00:00:00' },
  ]) {
    const other = { ...current, _meta: { ...current._meta, ...invalid } };
    assert.equal(verifiedGoalProvenance({ ...snapshot, current: other }, '12345678', proof), null);
  }
});

test('the lease rejects a mismatched receipt and does not send a chosen source or snapshot', async () => {
  const revision = '1'.repeat(64);
  const proof = { revision, contentSha256: 'a'.repeat(64) };
  const replies = [{ ...proof, revision: '2'.repeat(64) }, { revision }, { revision, contentSha256: null }, proof];
  const pipe = objectReader(async message => {
    assert.deepEqual(message, { method: 'read-native-evidence' });
    return replies.shift()!;
  });
  await assert.rejects(pipe.nativeEvidence(revision), /Invalid native score evidence/);
  await assert.rejects(pipe.nativeEvidence(revision), /Invalid native score evidence/);
  assert.equal(await pipe.nativeEvidence(revision), null);
  assert.deepEqual(await pipe.nativeEvidence(revision), proof);
});
