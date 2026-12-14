import { createHash, randomUUID } from 'node:crypto';
import { createError } from 'h3';
import { numericId, transaction, type Tx } from './connection.ts';

// Persist the receipt and the mutation in one commit. Conflicting retries never run work.
export function command(
  domain: 'community' | 'ugc' | 'identity',
  user: number,
  request: unknown,
  kind: string,
  payload: unknown,
  work: (sql: Tx, run: string) => Promise<number>,
) {
  const key = request ?? randomUUID();
  if (typeof key !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(key))
    throw createError({ statusCode: 400, statusMessage: 'Invalid requestId' });
  const digest = createHash('sha256')
    .update(JSON.stringify([kind, payload]))
    .digest('hex');
  return transaction(domain, async (sql, run) => {
    const table = sql(domain + '.write_receipt');
    const [claim] = await sql`INSERT INTO ${table}(run_id,user_id,nonce,digest)
      VALUES(${run},${numericId(user)},${key},${digest}) ON CONFLICT DO NOTHING RETURNING nonce`;
    if (!claim) {
      const [prior] =
        await sql`SELECT digest,result FROM ${table} WHERE run_id=${run} AND user_id=${user} AND nonce=${key}`;
      if (prior?.digest !== digest || !prior.result)
        throw createError({ statusCode: 409, statusMessage: 'Conflicting request' });
      return numericId(prior.result);
    }
    const result = numericId(await work(sql, run));
    const updated =
      await sql`UPDATE ${table} SET result=${result} WHERE run_id=${run} AND user_id=${user} AND nonce=${key} AND result IS NULL`;
    if (updated.count !== 1) throw Error('Missing write receipt');
    return result;
  });
}
