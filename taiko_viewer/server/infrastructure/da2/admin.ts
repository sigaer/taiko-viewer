import type { AdminActionLogInput, AdminActionLogRecord } from '../../utils/admin/audit.ts';
import { numericId, transaction } from './connection.ts';

export function appendAudit(input: AdminActionLogInput, serialize: (value: unknown) => string) {
  return transaction('admin', async (sql, run) => {
    const data = (value: unknown) => (value === undefined ? null : serialize(value));
    const [row] = await sql`INSERT INTO admin.web_admin_action_logs
      (run_id,partition_key,actor_type,actor_id,actor_name,source,target_type,target_key,action,
        before_data,after_data,extra_data,created_at)
      VALUES (${run},'runtime',${input.actorType},${input.actorId || null},${input.actorName || null},
        ${input.source},${input.targetType},${input.targetKey},${input.action},
        ${data(input.before)}::text::jsonb,${data(input.after)}::text::jsonb,${data(input.extra)}::text::jsonb,now())
      RETURNING id`;
    return numericId(row.id);
  });
}

type Filter = {
  keyword: string;
  source: string;
  action: string;
  targetType: string;
  excludeActions: string[];
  pageSize: number;
  offset: number;
};
export function auditPage(filter: Filter) {
  return transaction('admin', async (sql, run) => {
    const pattern = '%' + filter.keyword + '%';
    const where = sql`WHERE run_id=${run}
      ${filter.source ? sql`AND source=${filter.source}` : sql``}
      ${filter.action ? sql`AND action=${filter.action}` : sql``}
      ${filter.targetType ? sql`AND target_type=${filter.targetType}` : sql``}
      ${filter.excludeActions.length ? sql`AND action NOT IN ${sql(filter.excludeActions)}` : sql``}
      ${
        filter.keyword
          ? sql`AND (target_key ILIKE ${pattern} OR actor_name ILIKE ${pattern}
        OR actor_id ILIKE ${pattern} OR source ILIKE ${pattern} OR target_type ILIKE ${pattern})`
          : sql``
      }`;
    const records = await sql`WITH matches AS (SELECT * FROM admin.web_admin_action_logs ${where})
       SELECT page.*,totals.total FROM (SELECT count(*) AS total FROM matches) totals
       LEFT JOIN (SELECT * FROM matches ORDER BY created_at DESC,id DESC LIMIT ${filter.pageSize}
         OFFSET ${filter.offset}) page ON true ORDER BY page.created_at DESC,page.id DESC`;
    const rows = records
      .filter((row) => row.id !== null)
      .map(
        (r): AdminActionLogRecord => ({
          id: numericId(r.id),
          actor_type: r.actor_type,
          actor_id: r.actor_id,
          actor_name: r.actor_name,
          source: r.source,
          target_type: r.target_type,
          target_key: r.target_key,
          action: r.action,
          before_json: JSON.stringify(r.before_data),
          after_json: JSON.stringify(r.after_data),
          extra_json: JSON.stringify(r.extra_data),
          created_at: r.created_at.toISOString(),
        }),
      );
    return { rows, total: Number(records[0].total) };
  });
}
