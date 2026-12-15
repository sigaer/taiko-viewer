import { createError } from 'h3';
import { command } from './commands.ts';
import { numericId, transaction } from './connection.ts';

// Only an unexpired, server-issued proof may create the binding. No caller-supplied verification flag.
export function confirmBinding(user: number, binding: number, source: string, nonce: string) {
  return command('identity', user, nonce, 'bind', [binding, source], async (sql) => {
    const [row] = await sql`SELECT identity.consume_binding(${user},${numericId(binding)},${source}) AS id`;
    return numericId(row.id);
  });
}

export function revokeBinding(user: number, binding: number, nonce: string) {
  return command('identity', user, nonce, 'revoke', [binding], async (sql) => {
    const [row] = await sql`SELECT identity.retire_binding(${user},${numericId(binding)},${nonce}) AS id`;
    return numericId(row.id);
  });
}

export function switchBinding(user: number, id: number) {
  return transaction('identity', async (sql, run) => {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${run + '/binding/' + user},0))`;
    const [target] = await sql`SELECT identity.lock_owned_binding(${run},${user},${id},false) AS owned`;
    if (!target.owned) throw createError({ statusCode: 404, statusMessage: '未找到该绑定记录' });
    await sql`UPDATE identity.web_taiko_bindings SET is_current=0,updated_at=localtimestamp
      WHERE run_id=${run} AND user_id=${user} AND is_current=1 AND id<>${id}`;
    const saved = await sql`UPDATE identity.web_taiko_bindings SET is_current=1,updated_at=localtimestamp
      WHERE run_id=${run} AND user_id=${user} AND id=${id}`;
    if (saved.count !== 1) throw createError({ statusCode: 409, statusMessage: 'profile-changed' });
    return { ok: true };
  });
}
