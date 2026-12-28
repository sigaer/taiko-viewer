import type { Tx } from './connection.ts';
import type { CrossNetworkHit } from '../../services/user-activity/cross-network.ts';

// 1 remains reserved for existing exclusions. 2 can be reverted independently
// and is cleared if the device is later attributed to an account that day.
export const CROSS_NETWORK_SUSPECT = 2;

export async function classifyVisits(sql: Tx, run: string, hits: CrossNetworkHit[], apply: boolean) {
  if (!hits.length) return [];
  // Nginx timestamps the end of the response to whole seconds. Require a
  // unique row even before filtering out accounts and previously seen devices.
  const candidates = sql`
    WITH hits AS (
      SELECT network, to_timestamp(time / 1000.0) AT TIME ZONE 'Asia/Shanghai' AS stamp
      FROM jsonb_to_recordset(${JSON.stringify(hits)}::text::jsonb) AS h(time bigint, network text)
    ), matched AS (
      SELECT v.*, count(*) OVER (PARTITION BY h.network, h.stamp) AS matches
      FROM hits h JOIN admin.web_daily_visitors v
        ON v.run_id=${run} AND v.day=h.stamp::date AND v.ip_key=h.network
        AND v.first_seen_at >= h.stamp - interval '1 second'
        AND v.first_seen_at < h.stamp + interval '1 second'
    )
    SELECT day, visitor_key FROM matched m
    WHERE matches=1 AND user_id IS NULL AND is_suspect=0 AND partition_key='runtime'
      AND NOT EXISTS (SELECT FROM admin.web_daily_visitors old WHERE old.run_id=m.run_id
        AND old.visitor_key=m.visitor_key AND old.day<m.day)`;
  if (!apply) return sql`SELECT day::text FROM (${candidates}) c`;
  return sql`UPDATE admin.web_daily_visitors v SET is_suspect=${CROSS_NETWORK_SUSPECT}
    FROM (${candidates}) c WHERE v.run_id=${run} AND v.day=c.day AND v.visitor_key=c.visitor_key
      AND v.user_id IS NULL AND v.is_suspect=0 RETURNING v.day::text`;
}
