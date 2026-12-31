import type { BindingRow } from '../../internal/account/binding-read.ts';
import type { AccountRow } from '../../internal/account/shared.ts';
import { numericId, transaction } from './connection.ts';

export function profileSnapshot(userId: number) {
  return transaction('identity', async (sql, run) => {
    const user = numericId(userId);
    const [account] = await sql`SELECT id,username,email,email_verified,avatar_url,
      created_at AT TIME ZONE 'Asia/Shanghai' AS created_at,updated_at AT TIME ZONE 'Asia/Shanghai' AS updated_at
      FROM identity.web_user_accounts WHERE run_id=${run} AND id=${user}`;
    if (!account) return null;
    const rows = await sql`SELECT b.id,b.user_id,b.taiko_id,b.source,b.manual_account_id,b.is_current,
      b.verified_title,b.verified_titleplate_id,b.mydon_showcase_layout,m.nickname AS display_name,
      b.created_at AT TIME ZONE 'Asia/Shanghai' AS created_at,b.updated_at AT TIME ZONE 'Asia/Shanghai' AS updated_at,
      EXISTS(SELECT FROM identity.web_taiko_binding_revocations r WHERE r.run_id=b.run_id AND r.binding_id=b.id) AS revoked
      FROM identity.web_taiko_bindings b LEFT JOIN identity.taiko_manual_accounts m
      ON m.run_id=b.run_id AND m.taiko_id=b.manual_account_id
      WHERE b.run_id=${run} AND b.user_id=${user} ORDER BY b.is_current DESC,b.id LIMIT 129`;
    if (rows.length > 128 || rows.some((r) => r.revoked) ||
        (rows.length && rows.filter(r => Number(r.is_current) === 1).length !== 1))
      throw Error('Unresolved profile identity');
    const [pending] = await sql`SELECT id,taiko_id,provider,challenge_name,original_title,original_titleplate_id,
      expires_at AT TIME ZONE 'Asia/Shanghai' AS expires_at FROM identity.web_taiko_binding_verifications
      WHERE run_id=${run} AND user_id=${user} AND expires_at>localtimestamp`;
    const [qq] = await sql`SELECT qq_number,status,verified_at AT TIME ZONE 'Asia/Shanghai' AS verified_at,
      created_at AT TIME ZONE 'Asia/Shanghai' AS created_at FROM identity.web_user_qq_bindings
      WHERE run_id=${run} AND user_id=${user} AND status IN ('pending','active')`;
    return {
      account: { ...account, id: numericId(account.id), email_verified: Number(account.email_verified) } as AccountRow,
      bindings: rows.map((r) => ({ ...r, id: numericId(r.id), user_id: user, is_current: Number(r.is_current) }) as BindingRow),
      pending, qq,
    };
  });
}
