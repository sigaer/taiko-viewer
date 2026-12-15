import { createError } from 'h3';
import { numericId, transaction, type Tx } from './connection.ts';

type Purpose = 'register' | 'reset';
const codeTable = (purpose: Purpose) => purpose === 'register'
  ? 'identity.web_email_verifications'
  : 'identity.web_password_resets';

function reject(statusCode: number, statusMessage: string): never {
  throw createError({ statusCode, statusMessage });
}

async function lockEmail(sql: Tx, run: string, email: string) {
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${run + '/email/' + email},0))`;
}

// Reserve the cooldown while delivering. An unsuccessful delivery rolls the
// reservation back so it cannot invalidate the previous usable code.
export function sendVerification(
  email: string, purpose: Purpose, hash: string, expiresAt: Date, deliver: () => Promise<void>
) {
  return transaction('identity', async (sql, run) => {
    await lockEmail(sql, run, email);
    const [existing] = await sql`SELECT id FROM identity.web_user_accounts
      WHERE run_id=${run} AND lower(email)=lower(${email})`;
    if (purpose === 'register' && existing) reject(409, '该邮箱已注册');
    if (purpose === 'reset' && !existing) reject(404, '该邮箱未注册');
    const table = sql(codeTable(purpose));
    const filter = purpose === 'register' ? sql`AND purpose='register'` : sql``;
    const [recent] = await sql`SELECT FROM ${table} WHERE run_id=${run} AND lower(email)=lower(${email})
      ${filter} AND created_at > localtimestamp - interval '60 seconds' LIMIT 1`;
    if (recent) reject(429, '验证码发送过于频繁，请稍后再试');
    if (purpose === 'register') {
      await sql`INSERT INTO identity.web_email_verifications
        (run_id,partition_key,id,email,purpose,code_hash,expires_at,created_at)
        VALUES (${run},'runtime',nextval('identity.email_code_id_seq'),${email},'register',
                ${hash},${expiresAt}::timestamptz,localtimestamp)`;
    } else {
      await sql`INSERT INTO identity.web_password_resets
        (run_id,partition_key,id,email,code_hash,expires_at,created_at)
        VALUES (${run},'runtime',nextval('identity.email_code_id_seq'),${email},
                ${hash},${expiresAt}::timestamptz,localtimestamp)`;
    }
    await deliver();
    return { ok: true };
  });
}

async function consume(sql: Tx, run: string, email: string, purpose: Purpose, hash: string) {
  const table = sql(codeTable(purpose));
  const filter = purpose === 'register' ? sql`AND purpose='register'` : sql``;
  const consumed = await sql`UPDATE ${table} SET consumed_at=localtimestamp
    WHERE run_id=${run} AND code_hash=${hash} AND consumed_at IS NULL AND expires_at>localtimestamp
    AND id=(SELECT id FROM ${table} WHERE run_id=${run} AND lower(email)=lower(${email})
      ${filter} ORDER BY id DESC LIMIT 1)`;
  if (!consumed.count) reject(400, '验证码错误或已失效');
}

export async function registerVerified(username: string, email: string, hash: string, password: string) {
  try {
    return await transaction('identity', async (sql, run) => {
      await lockEmail(sql, run, email);
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${run + '/username/'} || lower(${username}),0))`;
      const matches = await sql`SELECT lower(username)=lower(${username}) AS same_name
        FROM identity.web_user_accounts WHERE run_id=${run}
        AND (lower(username)=lower(${username}) OR lower(email)=lower(${email}))`;
      if (matches.some((row) => row.same_name)) reject(409, '用户名已存在');
      if (matches.length) reject(409, '邮箱已注册');
      await consume(sql, run, email, 'register', hash);
      const [user] = await sql`INSERT INTO identity.web_user_accounts
        (run_id,partition_key,id,username,email,password_hash,email_verified,created_at,updated_at)
        VALUES (${run},'runtime',nextval('identity.account_id_seq'),${username},${email},${password},1,
          localtimestamp,localtimestamp) RETURNING id`;
      return { userId: numericId(user.id) };
    });
  } catch (error) {
    if ((error as {code?: string}).code === '23505') reject(409, '用户名或邮箱已注册');
    throw error;
  }
}

export function resetVerified(email: string, hash: string, password: string) {
  return transaction('identity', async (sql, run) => {
    await lockEmail(sql, run, email);
    await consume(sql, run, email, 'reset', hash);
    const [user] = await sql`UPDATE identity.web_user_accounts SET password_hash=${password},updated_at=localtimestamp
      WHERE run_id=${run} AND lower(email)=lower(${email}) RETURNING id`;
    if (!user) reject(404, '该邮箱未注册');
    await sql`INSERT INTO identity.session_revocation(run_id,session_hash)
      SELECT run_id,session_hash FROM identity.live_session WHERE run_id=${run} AND user_id=${user.id}
      ON CONFLICT DO NOTHING`;
    return { ok: true };
  });
}

export function replaceAvatar(user: number, url: string | null, key: string | null) {
  return transaction('identity', async (sql, run) => {
    const [account] = await sql`SELECT avatar_key FROM identity.web_user_accounts
      WHERE run_id=${run} AND id=${numericId(user)} FOR UPDATE`;
    if (!account) reject(404, '用户不存在');
    await sql`UPDATE identity.web_user_accounts SET avatar_key=${key},avatar_url=${url},updated_at=localtimestamp
      WHERE run_id=${run} AND id=${user}`;
    return account.avatar_key as string | null;
  });
}
