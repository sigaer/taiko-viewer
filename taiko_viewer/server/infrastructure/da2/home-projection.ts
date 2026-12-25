import { transaction, numericId } from './connection.ts';
import { withPlayer } from './player.ts';

export type HomeKey = { user: number; binding: number; model: string; day: string };

export function homeRow<T>({ user, binding, model, day }: HomeKey, includeCheckpoint = false) {
  return transaction('product', async (sql, run) => {
    const [row] = await sql`WITH head AS MATERIALIZED (
      SELECT score.viewer_home_stamp(${run},${user},${binding}) AS stamp)
      SELECT h.stamp,p.summary,CASE WHEN ${includeCheckpoint} THEN p.checkpoint END AS checkpoint
      FROM head h LEFT JOIN product.web_home_projection p
      ON p.run_id=${run} AND p.binding_id=${binding} AND p.user_id=${user}
        AND p.stamp=h.stamp AND p.model=${model} AND p.day=${day}`;
    return { stamp: row.stamp as string | null, summary: row.summary as T | null, checkpoint: row.checkpoint as Buffer | null };
  });
}

export function homeCheckpoint({ user, binding, model }: HomeKey) {
  return withPlayer(user, binding, true, async ({ sql, run }) => {
    const [row] = await sql`SELECT checkpoint FROM product.web_home_projection
      WHERE run_id=${run} AND binding_id=${binding} AND user_id=${user} AND model=${model}`;
    return row?.checkpoint as Buffer | undefined;
  });
}

export function saveHome({ user, binding, model, day }: HomeKey, stamp: string, summary: unknown, checkpoint: Buffer) {
  return withPlayer(user, binding, true, async ({ sql, run }) => {
    const bytes = new Uint8Array(checkpoint.buffer, checkpoint.byteOffset, checkpoint.byteLength);
    const result = await sql`INSERT INTO product.web_home_projection
      (run_id,binding_id,user_id,stamp,model,day,summary,checkpoint)
      SELECT ${run},${binding},${user},${stamp},${model},${day},${JSON.stringify(summary)}::text::jsonb,${bytes}
      WHERE score.viewer_home_stamp(${run},${user},${binding})=${stamp}
      ON CONFLICT(run_id,binding_id) DO UPDATE SET user_id=excluded.user_id, stamp=excluded.stamp,
        model=excluded.model,day=excluded.day,summary=excluded.summary,checkpoint=excluded.checkpoint`;
    return result.count === 1;
  });
}

// One metadata scan per wakeup, including missed events and first sign-ins.
// Existing projections that need an update take precedence over initial builds.
export async function pendingHomes(model: string, day: string) {
  const active = await transaction('identity', (sql,run) => sql`
    SELECT b.user_id,b.id FROM identity.web_taiko_bindings b WHERE b.run_id=${run} AND b.is_current=1
      AND EXISTS(SELECT FROM identity.live_session l WHERE l.run_id=b.run_id AND l.user_id=b.user_id)`);
  if (!active.length) return [];
  return transaction('product', async (sql,run) => {
    const rows = await sql`WITH heads AS MATERIALIZED (
      SELECT user_id,id,score.viewer_home_stamp(${run},user_id,id) AS stamp
      FROM jsonb_to_recordset(${JSON.stringify(active)}::text::jsonb) AS a(user_id numeric,id numeric))
      SELECT h.user_id FROM heads h LEFT JOIN product.web_home_projection p
        ON p.run_id=${run} AND p.binding_id=h.id AND p.user_id=h.user_id
      WHERE h.stamp IS NOT NULL AND (p.stamp IS DISTINCT FROM h.stamp OR p.day<>${day} OR p.model<>${model})
      ORDER BY p.stamp IS NULL,h.id DESC`;
    return rows.map(row => numericId(row.user_id));
  });
}
