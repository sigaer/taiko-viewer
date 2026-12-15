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

function checkCommand(binding: unknown, request: unknown) {
  if (!Number.isSafeInteger(binding) || Number(binding) < 1 || typeof request !== 'string')
    throw createError({ statusCode: 400, statusMessage: 'Missing binding confirmation reference' });
  return { binding: Number(binding), request };
}

async function withProof<T>(action: () => Promise<T>) {
  try {
    return await action();
  } catch (error) {
    if (['P0001', 'P0002', '23505'].includes(String((error as { code?: string }).code)))
      throw createError({ statusCode: 409, statusMessage: 'Binding verification expired or changed' });
    throw error;
  }
}

export async function confirmVerified(user: number, payload: Record<string, unknown> | null) {
  const { binding, request } = checkCommand(payload?.bindingId, payload?.requestId);
  const source = payload?.taikoId;
  if (typeof source !== 'string' || !/^\d{1,25}$/.test(source) || /^98\d{16}$/.test(source))
    throw createError({ statusCode: 400, statusMessage: 'Invalid source' });
  await withProof(() => confirmBinding(user, binding, source, request));
  return { ok: true };
}

export async function removeVerified(user: number, payload: Record<string, unknown> | null) {
  const { binding, request } = checkCommand(payload?.bindingId, payload?.requestId);
  await withProof(() => revokeBinding(user, binding, request));
  return transaction('identity', async (sql, run) => {
    const [saved] = await sql`SELECT taiko_id,remaining_count FROM identity.web_taiko_binding_revocations
    WHERE run_id=${run} AND user_id=${user} AND binding_id=${binding} AND operation_id=${request.replaceAll('-', '')}`;
    if (!saved) throw Error('Missing revocation');
    return { ok: true, removedTaikoId: saved.taiko_id, remainingCount: Number(saved.remaining_count) };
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
