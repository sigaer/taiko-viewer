import { createError } from 'h3';
import { numericId, transaction } from './connection.ts';

export function readQqBinding(userId: number) {
  return transaction('identity', async (sql, run) => {
    const [row] = await sql`SELECT qq_number,status,verified_at AT TIME ZONE 'Asia/Shanghai' AS verified_at,
      created_at AT TIME ZONE 'Asia/Shanghai' AS created_at FROM identity.web_user_qq_bindings
      WHERE run_id=${run} AND user_id=${numericId(userId)} AND status IN ('pending','active')`;
    return row;
  });
}

export async function prepareQq(
  userId: number, qqNumber: string, hash: string, expiresAt: Date, deliver: () => Promise<void>
) {
  try {
    await transaction('identity', async (sql, run) => {
      const user = numericId(userId);
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${run + '/qq-user/' + user},0))`;
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${run + '/qq-number/' + qqNumber},0))`;
      const rows = await sql`SELECT id,user_id,qq_number,status,
        updated_at > localtimestamp - interval '60 seconds' AS recent
        FROM identity.web_user_qq_bindings WHERE run_id=${run} AND (user_id=${user} OR qq_number=${qqNumber})
        ORDER BY id FOR UPDATE`;
      const target = rows.find(row => row.qq_number === qqNumber);
      const own = rows.find(row => numericId(row.user_id) === user);
      if (target && target !== own && target.status !== 'removed') {
        throw createError({ statusCode: 409, statusMessage: target.status === 'active'
          ? '该 QQ 号已被其他账号绑定' : '该 QQ 号正在其他账号中验证' });
      }
      if (own?.status === 'active')
        throw createError({ statusCode: 409, statusMessage: '您已绑定 QQ 号，请先解绑后再绑定新号' });
      if (own?.status === 'pending' && own.qq_number === qqNumber && own.recent)
        throw createError({ statusCode: 429, statusMessage: '验证码发送过于频繁，请稍后再试' });
      if (own && target && target !== own)
        await sql`DELETE FROM identity.web_user_qq_bindings
          WHERE run_id=${run} AND id=${target.id} AND status='removed'`;
      const reuse = own || target;
      if (reuse) {
        await sql`UPDATE identity.web_user_qq_bindings SET user_id=${user},qq_number=${qqNumber},
          status='pending',verify_code_hash=${hash},verify_code_expires_at=${expiresAt}::timestamptz,
          verify_attempts=0,verified_at=NULL,updated_at=localtimestamp WHERE run_id=${run} AND id=${reuse.id}`;
      } else {
        await sql`INSERT INTO identity.web_user_qq_bindings(run_id,partition_key,id,user_id,qq_number,status,
          verify_code_hash,verify_code_expires_at,verify_attempts,created_at,updated_at)
          VALUES (${run},'runtime',nextval('identity.qq_binding_id_seq'),${user},${qqNumber},'pending',
            ${hash},${expiresAt}::timestamptz,0,localtimestamp,localtimestamp)`;
      }
      await deliver();
    });
  } catch (error) {
    if ((error as { code?: string }).code === '23505')
      throw createError({ statusCode: 409, statusMessage: '该 QQ 号正在其他账号中验证' });
    throw error;
  }
}

export function verifyQq(userId: number, hash: string) {
  return transaction('identity', async sql => {
    const [row] = await sql`SELECT * FROM identity.confirm_qq_binding(${numericId(userId)},${hash})`;
    // Return before reporting a mismatch so the failed attempt is committed.
    return row;
  });
}

export function removeQq(userId: number) {
  return transaction('identity', async (sql, run) => {
    const [row] = await sql`UPDATE identity.web_user_qq_bindings SET status='removed',
      verify_code_hash=NULL, verify_code_expires_at=NULL, verify_attempts=0, updated_at=localtimestamp
      WHERE run_id=${run} AND user_id=${numericId(userId)} AND status IN ('pending','active') RETURNING qq_number`;
    return row;
  });
}
