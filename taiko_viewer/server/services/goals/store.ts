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
import type { Pool, PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import { sameGoalIntent } from '../../../utils/portfolioGoalIntent.ts';
import type { PlayerGoal } from '../../../types/player-goal.ts';
export class GoalConflict extends Error {}
export type GoalBindingIdentity = { taikoId: string; source: string };
export type PlayerDb = Pick<Pool, 'execute'> | typeof product;
export type GoalConnection = PlayerTx | PoolConnection;
export async function chartLocked(db: PlayerDb | GoalConnection, taikoId: string, song: number, level: number) {
  if ('sql' in db) return isLocked(db.sql, db.run, taikoId, song, level);
  if (!('execute' in db)) return transaction('product', (sql, run) => isLocked(sql, run, taikoId, song, level));
  const [rows] = await db.execute<RowDataPacket[]>(
    'SELECT id FROM web_song_locks WHERE taiko_id=? AND song_no=? AND level=? AND is_locked=1 LIMIT 1',
    [taikoId, song, level],
  );
  return Boolean(rows.length);
}
export async function readActiveGoal(
  db: PlayerDb | GoalConnection,
  userId: number,
  bindingId: number,
): Promise<PlayerGoal | null> {
  if ('sql' in db) return loadGoal(db, 'active');
  if (!('execute' in db)) return withPlayer(userId, bindingId, false, (tx) => loadGoal(tx, 'active'));
  const [rows] = await db.execute<RowDataPacket[]>(
    "SELECT g.id, g.goal_data FROM web_player_goals g JOIN web_taiko_bindings b ON b.id=g.binding_id AND b.user_id=g.user_id JOIN web_user_accounts u ON u.id=g.user_id WHERE g.user_id=? AND g.binding_id=? AND g.status='active' LIMIT 1",
    [userId, bindingId],
  );
  return rows[0] ? { ...JSON.parse(rows[0].goal_data), id: String(rows[0].id) } : null;
}
export async function withGoalOwner<T>(
  db: Pool | typeof product,
  userId: number,
  profileId: string,
  sourceIdentity: GoalBindingIdentity | undefined,
  external: boolean,
  action: (connection: GoalConnection) => Promise<T>,
): Promise<T> {
  if (!('execute' in db)) {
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
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [owners] = await connection.execute<RowDataPacket[]>(
      'SELECT id FROM web_user_accounts WHERE id=? FOR UPDATE',
      [userId],
    );
    if (!owners.length) throw new GoalConflict('owner-deleted');
    const [bindings] = await connection.execute<RowDataPacket[]>(
      'SELECT id,taiko_id,source FROM web_taiko_bindings WHERE user_id=? ORDER BY is_current DESC, id ASC FOR UPDATE',
      [userId],
    );
    if (String(bindings[0]?.id) !== profileId || (external && bindings[0].source === 'manual'))
      throw new GoalConflict('profile-changed');
    if (
      sourceIdentity &&
      (bindings[0]?.taiko_id !== sourceIdentity.taikoId || bindings[0]?.source !== sourceIdentity.source)
    )
      throw new GoalConflict('profile-changed');
    const result = await action(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
// The binding lock serializes writes and conflicts with switch/unbind updates.
// No Python computation runs while this transaction holds a lock.
export async function mutateGoal(
  db: Pool | typeof product,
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
    const sqlTime = now.replace('T', ' ').replace('Z', '');
    if (active) {
      if ('sql' in connection)
        await finishGoal(connection, { ...active, status: 'cancelled', cancelledAt: now }, now);
      else
        await connection.execute(
          "UPDATE web_player_goals SET status='cancelled', cancelled_at=?, updated_at=?, goal_data=? WHERE id=?",
          [sqlTime, sqlTime, JSON.stringify({ ...active, status: 'cancelled', cancelledAt: now }), active.id],
        );
    }
    let result: PlayerGoal | null = null;
    if (next) {
      // The capture inside prepare is the causal boundary; persistence time is separate.
      const goal = { ...next, createdAt: now };
      if ('sql' in connection) return insertGoal(connection, goal);
      const [inserted] = await connection.execute<ResultSetHeader>(
        'INSERT INTO web_player_goals (user_id,binding_id,song_id,difficulty_type,goal_type,source,source_basis,source_mode,source_rank,source_revision,source_generated_at,baseline_version,goal_data,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)',
        [
          userId,
          Number(profileId),
          goal.songId,
          goal.difficultyType,
          goal.goalType,
          goal.source,
          goal.sourceBasis,
          goal.sourceMode,
          goal.sourceRank,
          goal.sourceRevision,
          goal.sourceGeneratedAt.replace('T', ' ').replace('Z', ''),
          JSON.stringify(goal),
          sqlTime,
          sqlTime,
        ],
      );
      result = { ...goal, id: String(inserted.insertId) };
    }
    return result;
  });
}
