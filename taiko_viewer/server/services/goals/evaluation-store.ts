import { loadGoal, withPlayer, finishGoal } from '../../infrastructure/da2/player.ts';
import type { product } from '../../infrastructure/da2/product.ts';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import type { PlayerGoal } from '../../../types/player-goal.ts';
import { evaluateGoal, type GoalObservation } from '../../../utils/goalEvaluation.ts';
import { GoalConflict, withGoalOwner, type GoalConnection, type PlayerDb } from './store.ts';
import type { GoalBindingIdentity } from './store.ts';
export async function readRecentCompletedGoal(
  db: PlayerDb,
  userId: number,
  bindingId: number,
): Promise<PlayerGoal | null> {
  if (!('execute' in db)) {
    const goal = await withPlayer(userId, bindingId, false, (tx) => loadGoal(tx, 'latest'));
    return goal?.status === 'completed' ? goal : null;
  }
  const [rows] = await db.execute<RowDataPacket[]>(
    'SELECT g.id,g.status,g.goal_data FROM web_player_goals g JOIN web_taiko_bindings b ON b.id=g.binding_id AND b.user_id=g.user_id JOIN web_user_accounts u ON u.id=g.user_id WHERE g.user_id=? AND g.binding_id=? ORDER BY g.id DESC LIMIT 1',
    [userId, bindingId],
  );
  return rows[0]?.status === 'completed' ? { ...JSON.parse(rows[0].goal_data), id: String(rows[0].id) } : null;
}
export async function evaluateStoredGoal(
  db: Pool | typeof product,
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
    if ('sql' in connection) {
      const stored = await loadGoal(connection, 'specific', expectedId);
      if (!stored || stored.status === 'cancelled') throw new GoalConflict('goal-changed');
      goal = stored;
    } else {
      const [rows] = await connection.execute<RowDataPacket[]>(
        'SELECT id,status,goal_data FROM web_player_goals WHERE id=? AND user_id=? AND binding_id=? FOR UPDATE',
        [expectedId, userId, profileId],
      );
      if (!rows.length || rows[0].status === 'cancelled') throw new GoalConflict('goal-changed');
      goal = { ...JSON.parse(rows[0].goal_data), id: String(rows[0].id) };
    }
    const practice =
      goal.sourceMode === 'recommended' &&
      goal.goalType === 'practice' &&
      goal.targetData.comparison === 'manual';
    if (confirmPractice && !practice) throw new GoalConflict('goal-changed');
    if (goal.status === 'completed') {
      if ('sql' in connection) {
        if ((await loadGoal(connection, 'latest'))?.id !== expectedId) throw new GoalConflict('goal-changed');
      } else {
        const [latest] = await connection.execute<RowDataPacket[]>(
          'SELECT id FROM web_player_goals WHERE user_id=? AND binding_id=? ORDER BY id DESC LIMIT 1',
          [userId, profileId],
        );
        if (String(latest[0]?.id) !== expectedId) throw new GoalConflict('goal-changed');
      }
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
    const sqlTime = now.replace('T', ' ').replace('Z', '');
    if ('sql' in connection) await finishGoal(connection, completed, now);
    else {
      const [updated] = await connection.execute<any>(
        "UPDATE web_player_goals SET status='completed',completed_at=?,updated_at=?,goal_data=? WHERE id=? AND status='active'",
        [sqlTime, sqlTime, JSON.stringify(completed), goal.id],
      );
      if (updated.affectedRows !== 1) throw new GoalConflict('goal-changed');
    }
    console.info('[goal-eval] completed', { durationMs: Math.round(performance.now() - started) });
    return { outcome: 'completed' as const, goal: completed };
  });
}
