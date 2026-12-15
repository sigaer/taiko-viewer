import { loadGoal, withPlayer, finishGoal } from '../../infrastructure/da2/player.ts';
import type { product } from '../../infrastructure/da2/product.ts';
import type { PlayerGoal } from '../../../types/player-goal.ts';
import { evaluateGoal, type GoalObservation } from '../../../utils/goalEvaluation.ts';
import { GoalConflict, withGoalOwner, type GoalConnection, type PlayerDb } from './store.ts';
import type { GoalBindingIdentity } from './store.ts';
export async function readRecentCompletedGoal(
  db: PlayerDb,
  userId: number,
  bindingId: number,
): Promise<PlayerGoal | null> {
  const goal = await withPlayer(userId, bindingId, false, (tx) => loadGoal(tx, 'latest'));
  return goal?.status === 'completed' ? goal : null;
}
export async function evaluateStoredGoal(
  db: typeof product,
  userId: number,
  profileId: string,
  expectedId: string,
  observe: (goal: PlayerGoal, connection: GoalConnection) => Promise<GoalObservation>,
  sourceIdentity?: GoalBindingIdentity,
  confirmPractice = false,
) {
  const started = performance.now();
  return withGoalOwner(db, userId, profileId, sourceIdentity, true, async (connection) => {
    let goal: PlayerGoal;
    {
      const stored = await loadGoal(connection, 'specific', expectedId);
      if (!stored || stored.status === 'cancelled') throw new GoalConflict('goal-changed');
      goal = stored;
    }
    const practice =
      goal.sourceMode === 'recommended' &&
      goal.goalType === 'practice' &&
      goal.targetData.comparison === 'manual';
    if (confirmPractice && !practice) throw new GoalConflict('goal-changed');
    if (goal.status === 'completed') {
      if ((await loadGoal(connection, 'latest'))?.id !== expectedId) throw new GoalConflict('goal-changed');
      return { outcome: 'completed' as const, goal };
    }
    if (goal.baselineVersion !== 1) {
      return { outcome: 'inconclusive' as const, goal };
    }
    if (practice && !confirmPractice) {
      return { outcome: 'active' as const, goal };
    }
    let evidence: PlayerGoal['completionEvidence'];
    if (!practice) {
      const observation = await observe(goal, connection);
      const result = evaluateGoal({ ...goal, ownerId: userId }, observation);
      if (result.outcome !== 'completed') {
        return { outcome: result.outcome, goal };
      }
      evidence = {
        evaluationVersion: 1,
        evaluatedAt: new Date().toISOString(),
        observationCapturedAt: observation.capturedAt,
        observationRevision: observation.revision,
        baselineRevision: goal.baseline.sourceRevision,
        source: observation.provenance!.source,
        provenance: observation.provenance!,
        result: result.result!,
      };
    }
    const now = evidence?.evaluatedAt ?? new Date().toISOString();
    const completed: PlayerGoal = {
      ...goal,
      status: 'completed',
      completedAt: now,
      ...(evidence ? { completionEvidence: evidence } : { practiceConfirmedAt: now }),
    };

    await finishGoal(connection, completed, now);
    console.info('[goal-eval] completed', { durationMs: Math.round(performance.now() - started) });
    return { outcome: 'completed' as const, goal: completed };
  });
}
