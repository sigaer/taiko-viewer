import { createHash } from 'node:crypto';
import type { AccountRow } from '../../internal/account/shared.ts';
import type { BindingRow } from '../../internal/account/binding-read.ts';
import { numericId, transaction, type Tx } from './connection.ts';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export async function lockSession(sql: Tx, hash: string) {
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${hash},0))`;
}

function account(row: Record<string, any> | undefined): AccountRow | null {
  if (!row) return null;
  return {
    id: numericId(row.id),
    username: row.username,
    email: row.email,
    email_verified: Number(row.email_verified),
    avatar_url: row.avatar_url,
    avatar_key: row.avatar_key,
    password_hash: row.password_hash,
    created_at: row.created_time,
    updated_at: row.updated_time,
  };
}

export const identity = {
  async publicProfiles(ids: string[]) {
    const profiles=new Map<string,{displayName:string,avatarUrl:string|null}>();
    if (!ids.length) return profiles;
    return transaction('identity',async(sql,run)=>{
      const rows=await sql`SELECT id::text,username,avatar_url FROM identity.web_user_accounts
        WHERE run_id=${run} AND id IN ${sql(ids)}`;
      for(const row of rows) profiles.set(row.id,{displayName:row.username,avatarUrl:row.avatar_url});
      return profiles;
    });
  },
  exists(userId: number, verified = false) {
    return transaction('identity', async (sql, run) => {
      const [account] = await sql`SELECT FROM identity.web_user_accounts WHERE run_id=${run}
        AND id=${numericId(userId)} AND (email_verified=1 OR NOT ${verified})`;
      return Boolean(account);
    });
  },
  passwordAccount(identifier: string, email: string) {
    return transaction('identity', async (sql, run) => {
      const matches = await sql`SELECT *,created_at AT TIME ZONE 'Asia/Shanghai' AS created_time,
        updated_at AT TIME ZONE 'Asia/Shanghai' AS updated_time
        FROM identity.web_user_accounts WHERE run_id=${run}
        AND (lower(username)=lower(${identifier}) OR lower(email)=lower(${email})) LIMIT 2`;
      return matches.length === 1 ? account(matches[0]) : null;
    });
  },

  issue(token: string, userId: number, expires: Date, passwordHash: string) {
    return transaction('identity', async (sql, run) => {
      // A reset serializes with password login. A request that checked
      // the prior password cannot create a session after revocation.
      await sql`SELECT id FROM identity.web_user_accounts
        WHERE run_id=${run} AND id=${numericId(userId)} FOR UPDATE`;
      const created = await sql`INSERT INTO identity.web_user_sessions
        (run_id,partition_key,session_token,user_id,expires_at,created_at,last_seen_at)
        SELECT run_id,'runtime',${token},id,${expires}::timestamptz,now(),now()
        FROM identity.web_user_accounts WHERE run_id=${run} AND id=${numericId(userId)} AND password_hash=${passwordHash}
        RETURNING user_id`;
      if (!created.length) throw Error('Account changed during session creation');
    });
  },

  session(token: string) {
    return transaction('identity', async (sql, run) => {
      const hash = digest(token);
      await lockSession(sql, hash);
      const [row] = await sql`UPDATE identity.web_user_sessions s SET last_seen_at=now()
        FROM identity.web_user_accounts a, identity.live_session l
        WHERE s.run_id=${run} AND s.session_token=${token} AND a.run_id=s.run_id AND s.user_id=a.id
          AND l.run_id=a.run_id AND l.user_id=a.id AND l.session_hash=${hash}
        RETURNING a.*,a.created_at AT TIME ZONE 'Asia/Shanghai' AS created_time,
        a.updated_at AT TIME ZONE 'Asia/Shanghai' AS updated_time`;
      const user = account(row);
      return user && { ...user, user_id: user.id, session_token: token };
    });
  },

  browser(token: string) {
    return transaction('identity', async (sql, run) => {
      const [row] = await sql`SELECT a.id::text AS subject,a.username FROM identity.live_session s
        JOIN identity.web_user_accounts a ON a.run_id=s.run_id AND a.id=s.user_id
        WHERE s.run_id=${run} AND s.session_hash=${digest(token)}`;
      return row
        ? { subject: String(row.subject), username: String(row.username), sessionHash: digest(token) }
        : null;
    });
  },

  revoke(token: string) {
    return transaction('identity', async (sql, run) => {
      const hash = digest(token);
      await lockSession(sql, hash);
      await sql`INSERT INTO identity.session_revocation(run_id,session_hash)
        SELECT run_id,session_hash FROM identity.live_session WHERE run_id=${run} AND session_hash=${hash}
        ON CONFLICT DO NOTHING`;
    });
  },

  async binding(userId: number): Promise<BindingRow | null> {
    return transaction('identity', async (sql, run) => {
      const rows = await sql`SELECT b.*,m.nickname AS display_name, count(*) OVER() AS binding_count,
        EXISTS (SELECT FROM identity.web_taiko_binding_revocations r WHERE r.run_id=b.run_id AND r.binding_id=b.id) AS revoked
        FROM identity.web_taiko_bindings b JOIN identity.web_user_accounts a ON b.run_id=a.run_id AND b.user_id=a.id
        LEFT JOIN identity.taiko_manual_accounts m ON m.run_id=b.run_id AND m.taiko_id=b.manual_account_id
        WHERE b.run_id=${run} AND b.user_id=${numericId(userId)}
        ORDER BY b.is_current DESC,b.id LIMIT 2`;
      if (!rows.length || rows[0].revoked) return null;
      if (Number(rows[0].binding_count) > 128 || Number(rows[1]?.is_current))
        throw Error('Ambiguous current binding');
      const { run_id, partition_key, revoked, binding_count, ...row } = rows[0];
      return {
        ...row,
        id: numericId(row.id),
        user_id: numericId(row.user_id),
        is_current: Number(row.is_current),
      } as BindingRow;
    });
  },

  oidcSubject(sub: string, issuer: string) {
    return transaction('identity', async (sql, run) => {
      const [row] = await sql`SELECT a.id::text AS id,a.username,a.email,a.email_verified::int,
        convert_from(i.subject,'UTF8') AS ourtaiko_subject FROM identity.web_user_accounts a
        LEFT JOIN identity.web_external_identities i ON i.run_id=a.run_id AND i.user_id=a.id
          AND i.issuer=convert_to(${issuer},'UTF8') WHERE a.run_id=${run} AND a.id=${sub}`;
      return row;
    });
  },
};
