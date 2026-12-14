import type { PlayerGoal } from '../../../types/player-goal.ts';
import { transaction, numericId, type Tx } from './connection.ts';
import { identity } from './identity.ts';

export type PlayerTx = { sql: Tx; run: string; user: number; binding: number };
export class BindingChanged extends Error {}

/** Identity locks the owner and binding for the lifetime of this Product transaction.
 * Publication leases (when required) always precede this lock. */
export function withPlayer<T>(
  user: number,
  binding: number,
  current: boolean,
  task: (tx: PlayerTx) => Promise<T>,
) {
  return transaction('product', async (sql, run) => {
    const [row] =
      await sql`SELECT identity.lock_owned_binding(${run},${numericId(user)},${numericId(binding)},${current}) AS allowed`;
    if (!row?.allowed) throw new BindingChanged('profile-changed');
    return task({ sql, run, user, binding });
  });
}

export async function assertCurrentSource(
  tx: PlayerTx,
  source?: { taikoId: string; source: string },
  external = false,
) {
  const binding = await identity.binding(tx.user);
  if (
    !binding ||
    binding.id !== tx.binding ||
    (external && binding.source === 'manual') ||
    (source && (binding.taiko_id !== source.taikoId || binding.source !== source.source))
  )
    throw new BindingChanged('profile-changed');
}

export async function isLocked(sql: Tx, run: string, taikoId: string, song: number, level: number) {
  const [row] = await sql`SELECT score.song_locked(${run},${taikoId},${song},${level}) AS locked`;
  return row.locked === true;
}

export async function loadGoal(
  { sql, run, user, binding }: PlayerTx,
  kind: 'active' | 'latest' | 'specific',
  id?: string,
): Promise<PlayerGoal | null> {
  const condition =
    kind === 'specific' ? sql`AND id=${id!}` : kind === 'active' ? sql`AND status='active'` : sql``;
  const [row] = await sql`SELECT id,goal_data FROM product.web_player_goals
    WHERE run_id=${run} AND user_id=${user} AND binding_id=${binding} ${condition}
    ORDER BY id DESC LIMIT 1`;
  return row ? { ...row.goal_data, id: String(row.id) } : null;
}

export async function insertGoal(
  { sql, run, user, binding }: PlayerTx,
  goal: Omit<PlayerGoal, 'id'>,
): Promise<PlayerGoal> {
  if (goal.profileId !== String(binding)) throw new BindingChanged('profile-changed');
  const [row] = await sql`INSERT INTO product.web_player_goals
     (run_id,partition_key,user_id,binding_id,song_id,difficulty_type,goal_type,source,source_basis,
      source_mode,source_rank,source_revision,source_generated_at,baseline_version,status,goal_data,created_at,updated_at)
     VALUES(${run},'runtime',${user},${binding},${goal.songId},${goal.difficultyType},${goal.goalType},${goal.source},
       ${goal.sourceBasis ?? null},${goal.sourceMode},${goal.sourceRank},${goal.sourceRevision},${goal.sourceGeneratedAt},
       ${goal.baselineVersion},'active',${JSON.stringify(goal)}::text::jsonb,${goal.createdAt},${goal.createdAt})
       RETURNING id`;
  return { ...goal, id: String(row.id) };
}

export async function finishGoal({ sql, run, user, binding }: PlayerTx, goal: PlayerGoal, now: string) {
  const changed = await sql`UPDATE product.web_player_goals SET status=${goal.status},
    completed_at=${goal.completedAt ?? null},cancelled_at=${goal.cancelledAt ?? null},
    updated_at=${now},goal_data=${JSON.stringify(goal)}::text::jsonb
    WHERE run_id=${run} AND user_id=${user} AND binding_id=${binding} AND id=${goal.id} AND status='active'`;
  if (changed.count !== 1) throw new BindingChanged('goal-changed');
}

export function completedGoals(user: number, binding: number, from: string, to: string) {
  return withPlayer(user, binding, false, async ({ sql, run }) => {
    const rows = await sql`SELECT id,goal_data FROM product.web_player_goals
      WHERE run_id=${run} AND user_id=${user} AND binding_id=${binding} AND status='completed'
      AND completed_at>=${from} AND completed_at<${to} ORDER BY completed_at,id`;
    return rows.map((row) => ({ ...row.goal_data, id: String(row.id) }) as PlayerGoal);
  });
}
