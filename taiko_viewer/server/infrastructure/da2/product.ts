import type { DeveloperTokenRow } from '../../internal/account/shared.ts';
import { numericId, transaction } from './connection.ts';

export const product = {
  developerClient(hash: string) {
    return transaction('product', async (sql, run) => {
      const rows =
        await sql`SELECT t.user_id,t.id::text AS token_id,c.client_id FROM product.web_developer_tokens t
        JOIN product.web_developer_api_clients c ON c.run_id=t.run_id AND c.application_id=t.application_id AND c.owner_user_id=t.user_id
        JOIN product.web_developer_applications a ON a.run_id=t.run_id AND a.id=t.application_id AND a.user_id=t.user_id
        WHERE t.run_id=${run} AND t.token_hash=${hash} AND t.status='active' AND t.revoked_at IS NULL
          AND c.status='active' AND a.status='approved' LIMIT 2`;
      return rows.length === 1
        ? {
            owner: numericId(rows[0].user_id),
            clientId: String(rows[0].client_id),
            tokenId: String(rows[0].token_id),
          }
        : null;
    });
  },
  consumeQuota(subject: string, limit: number) {
    return transaction('product', async (sql, run) => {
      const result = await sql`INSERT INTO product.web_taiko_open_api_daily_usage AS q
        (run_id,ip_address,api_name,day_key,request_count)
        VALUES(${run},${subject},'developer-api-v1',(now() AT TIME ZONE 'UTC')::date,1)
        ON CONFLICT(run_id,ip_address,api_name,day_key) DO UPDATE
        SET request_count=q.request_count+1 WHERE q.request_count<${limit}`;
      return result.count === 1;
    });
  },
  token(filter: { userId: number } | { hash: string }) {
    return transaction('product', async (sql, run): Promise<DeveloperTokenRow | null> => {
      const where =
        'hash' in filter ? sql`token_hash=${filter.hash}` : sql`user_id=${numericId(filter.userId)}`;
      const [row] = await sql`SELECT * FROM product.web_developer_tokens WHERE run_id=${run} AND ${where}
         AND status='active' AND revoked_at IS NULL ORDER BY issued_at DESC,id DESC LIMIT 1`;
      if (!row) return null;
      const { run_id, partition_key, ...data } = row;
      return {
        ...data,
        id: numericId(row.id),
        user_id: numericId(row.user_id),
        application_id: row.application_id === null ? null : numericId(row.application_id),
        issued_by_user_id: row.issued_by_user_id === null ? null : numericId(row.issued_by_user_id),
      } as DeveloperTokenRow;
    });
  },
  touch(id: number) {
    return transaction('product', async (sql, run) => {
      const result = await sql`UPDATE product.web_developer_tokens SET last_used_at=now()
        WHERE run_id=${run} AND id=${numericId(id)} AND status='active' AND revoked_at IS NULL`;
      if (result.count !== 1) throw Error('Developer token revoked');
    });
  },
  revoke(userId: number) {
    return transaction('product', async (sql, run) => {
      await sql`UPDATE product.web_developer_tokens SET status='revoked',revoked_at=now(),updated_at=now()
        WHERE run_id=${run} AND user_id=${numericId(userId)} AND status='active'`;
    });
  },
  recordActivity(userId: number, day: string) {
    return transaction('product', async (sql, run) => {
      await sql`INSERT INTO product.web_user_daily_activity(run_id,day,user_id)
        VALUES (${run},${day}::date,${numericId(userId)}) ON CONFLICT DO NOTHING`;
    });
  },
};
