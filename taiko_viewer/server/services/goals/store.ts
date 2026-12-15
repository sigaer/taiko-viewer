import {
  withPlayer,
  assertCurrentSource,
  BindingChanged,
  loadGoal,
  insertGoal,
  finishGoal,
  isLocked,
  type PlayerTx,
} from '../../infrastructure/da2/player.ts';
import type { product } from '../../infrastructure/da2/product.ts';
import { transaction } from '../../infrastructure/da2/connection.ts';
import { sameGoalIntent } from '../../../utils/portfolioGoalIntent.ts';
import type { PlayerGoal } from '../../../types/player-goal.ts';
export class GoalConflict extends Error {}
export type GoalBindingIdentity = { taikoId: string; source: string };
export type PlayerDb = typeof product;
export type GoalConnection = PlayerTx;
export async function chartLocked(db: PlayerDb | GoalConnection, taikoId: string, song: number, level: number) {
  if ('sql' in db) return isLocked(db.sql, db.run, taikoId, song, level);
  return transaction('product', (sql, run) => isLocked(sql, run, taikoId, song, level));
}
export async function readActiveGoal(
  db: PlayerDb | GoalConnection,
  userId: number,
  bindingId: number,
): Promise<PlayerGoal | null> {
  if ('sql' in db) return loadGoal(db, 'active');
  return withPlayer(userId, bindingId, false, (tx) => loadGoal(tx, 'active'));
}
export async function withGoalOwner<T>(
  db: typeof product,
  userId: number,
  profileId: string,
  sourceIdentity: GoalBindingIdentity | undefined,
  external: boolean,
  action: (connection: GoalConnection) => Promise<T>,
): Promise<T> {
  try {
    return await withPlayer(userId, Number(profileId), true, async (tx) => {
      await assertCurrentSource(tx, sourceIdentity, external);
      return action(tx);
    });
  } catch (error) {
    if (error instanceof BindingChanged) throw new GoalConflict(error.message);
    throw error;
  }
}
// The binding lock serializes writes and conflicts with switch/unbind updates.
// No Python computation runs while this transaction holds a lock.
export async function mutateGoal(
  db: typeof product,
  userId: number,
  profileId: string,
  expectedId: string | null,
  prepare: null | ((active: PlayerGoal | null, connection: GoalConnection) => Promise<Omit<PlayerGoal, 'id'>>),
  sourceIdentity?: GoalBindingIdentity,
): Promise<PlayerGoal | null> {
  return withGoalOwner(db, userId, profileId, sourceIdentity, false, async (connection) => {
    const active = await readActiveGoal(connection, userId, Number(profileId));
    if (expectedId !== null && (active?.id || null) !== expectedId) throw new GoalConflict('goal-changed');
    const next = prepare ? await prepare(active, connection) : null;
    if (next && active && sameGoalIntent(active, next)) {
      return active;
    }
    if ((active?.id || null) !== expectedId) throw new GoalConflict('goal-changed');
    const now = new Date().toISOString();

    if (active) {
      await finishGoal(connection, { ...active, status: 'cancelled', cancelledAt: now }, now);
    }
    let result: PlayerGoal | null = null;
    if (next) {
      // The capture inside prepare is the causal boundary; persistence time is separate.
      const goal = { ...next, createdAt: now };
      return insertGoal(connection, goal);
    }
    return result;
  });
}
