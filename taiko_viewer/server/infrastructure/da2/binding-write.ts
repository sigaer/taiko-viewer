import { createError } from 'h3';
import { transaction } from './connection.ts';

export function switchBinding(user: number, id: number) {
  return transaction('identity', async (sql, run) => {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${run + '/binding/' + user},0))`;
    const [target] = await sql`SELECT identity.lock_owned_binding(${run},${user},${id},false) AS owned`;
    if (!target.owned) throw createError({ statusCode: 404, statusMessage: '未找到该绑定记录' });
    const [selected] = await sql`SELECT id FROM identity.web_taiko_bindings
      WHERE run_id=${run} AND user_id=${user} AND is_current=1`;
    if (Number(selected?.id) === id) return { ok: true };
    await sql`UPDATE identity.web_taiko_bindings SET is_current=0,updated_at=localtimestamp
      WHERE run_id=${run} AND user_id=${user} AND is_current=1 AND id<>${id}`;
    const saved = await sql`UPDATE identity.web_taiko_bindings SET is_current=1,updated_at=localtimestamp
      WHERE run_id=${run} AND user_id=${user} AND id=${id}`;
    if (saved.count !== 1) throw createError({ statusCode: 409, statusMessage: 'profile-changed' });
    return { ok: true };
  });
}
