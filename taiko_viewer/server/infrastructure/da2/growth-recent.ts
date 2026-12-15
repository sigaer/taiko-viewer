import { createError } from 'h3';
import { assertCurrentSource, BindingChanged, withPlayer, type PlayerTx } from './player.ts';
import { GROWTH_RECENT_ALGORITHM_VERSION, type RecentCursor } from '../../services/growth-recent/store.ts';

async function getCursor({sql, run, user, binding}: PlayerTx): Promise<RecentCursor | null> {
  const [row] = await sql`SELECT cursor_token,observation_revision,algorithm_version,
      observation_observed_at AT TIME ZONE 'Asia/Shanghai' AS observed
    FROM product.web_growth_recent_cursors WHERE run_id=${run} AND user_id=${user} AND binding_id=${binding}`;
  return row ? {
    userId: user, bindingId: binding, token: row.cursor_token, observationRevision: row.observation_revision,
    observedAt: new Date(row.observed).toISOString(), algorithmVersion: row.algorithm_version
  } : null;
}

const conflict = () => createError({statusCode:409, statusMessage:'recent-boundary-changed'});

export function recentCursor(user: number, binding: number) {
  return withPlayer(user, binding, true, getCursor);
}

export function acknowledgeCursor(
  source: {taikoId: string; source: string}, expected: string | null,
  cursor: Omit<RecentCursor, 'algorithmVersion'>
) {
  // withPlayer locks the owning account and its current binding through the entire upsert.
  return withPlayer(cursor.userId, cursor.bindingId, true, async tx => {
    await assertCurrentSource(tx, source, true);
    const {sql, run, user, binding} = tx;
    const stored = await getCursor(tx);
    const result = {profileId: String(binding), acknowledgedToken: cursor.token};
    if (stored?.token === cursor.token && stored.algorithmVersion === GROWTH_RECENT_ALGORITHM_VERSION)
      return {...result, acknowledgedAt:stored.observedAt, unchanged:true};
    if ((stored?.token ?? null) !== expected) throw conflict();
    const rows = await sql`INSERT INTO product.web_growth_recent_cursors AS c
      (run_id,partition_key,user_id,binding_id,cursor_token,observation_revision,observation_observed_at,
       algorithm_version,created_at,updated_at)
      VALUES(${run},'runtime',${user},${binding},${cursor.token},${cursor.observationRevision},
        ${cursor.observedAt}::timestamptz AT TIME ZONE 'Asia/Shanghai',${GROWTH_RECENT_ALGORITHM_VERSION},localtimestamp,localtimestamp)
      ON CONFLICT(run_id,binding_id) DO UPDATE SET cursor_token=excluded.cursor_token,
        observation_revision=excluded.observation_revision,observation_observed_at=excluded.observation_observed_at,
        algorithm_version=excluded.algorithm_version,updated_at=localtimestamp
      WHERE c.user_id=excluded.user_id AND c.cursor_token=${expected}`;
    if (rows.count !== 1) throw conflict();
    return {...result, acknowledgedAt:cursor.observedAt, unchanged:false};
  }).catch(error => {
    if (error instanceof BindingChanged) throw createError({statusCode:409, statusMessage:'profile-changed'});
    throw error;
  });
}
