import { numericId, transaction } from './connection.ts';
import type { DeveloperApplicationRow } from '../../internal/account/shared.ts';

export async function applications(query: { id?: number; userId?: number; status?: string; limit?: number }) {
  const rows = await transaction('product', async (sql, run) => {
    const id = query.id ? sql`AND id=${numericId(query.id)}` : sql``;
    const user = query.userId ? sql`AND user_id=${numericId(query.userId)}` : sql``;
    const state = query.status ? sql`AND status=${query.status}` : sql``;
    return sql`SELECT id,user_id,status,reply_email,reason,image_urls_json,review_note,reviewed_by_user_id,
       reviewed_at AT TIME ZONE 'Asia/Shanghai' AS reviewed_at,
       created_at AT TIME ZONE 'Asia/Shanghai' AS created_at,updated_at AT TIME ZONE 'Asia/Shanghai' AS updated_at
       FROM product.web_developer_applications WHERE run_id=${run} ${id} ${user} ${state}
       ORDER BY created_at DESC,id DESC LIMIT ${Math.max(1, Math.min(50, query.limit || 10))}`;
  });
  if (!rows.length) return [];
  const people = await transaction('identity', async (sql, run) => {
    const ids = [
      ...new Set(
        rows
          .flatMap((row) => [row.user_id, row.reviewed_by_user_id])
          .filter((v) => v != null)
          .map(numericId),
      ),
    ];
    const found =
      await sql`SELECT id,username,email FROM identity.web_user_accounts WHERE run_id=${run} AND id IN ${sql(ids)}`;
    return new Map(found.map((row) => [numericId(row.id), row] as const));
  });
  return rows.flatMap((row) => {
    const user = numericId(row.user_id);
    const applicant = people.get(user);
    if (!applicant) return [];
    const reviewerId = row.reviewed_by_user_id === null ? null : numericId(row.reviewed_by_user_id);
    const reviewer = reviewerId ? people.get(reviewerId) : null;
    return [
      {
        ...(row as DeveloperApplicationRow),
        id: numericId(row.id),
        user_id: user,
        reviewed_by_user_id: reviewerId,
        applicant_id: user,
        applicant_username: applicant.username,
        applicant_email: applicant.email,
        reviewer_id: reviewerId,
        reviewer_username: reviewer?.username ?? null,
        reviewer_email: reviewer?.email ?? null,
      },
    ];
  });
}

export function supportList(user: number) {
  return transaction('community', async (sql, run) => {
    const rows = await sql`SELECT t.id,t.ticket_no,t.title,t.category,t.content,t.contact,t.status,t.mail_status,
      t.created_at AT TIME ZONE 'Asia/Shanghai' AS created_at,t.updated_at AT TIME ZONE 'Asia/Shanghai' AS updated_at,
      count(m.ticket_id)::int AS messages,
      count(*) FILTER(WHERE m.author_role='staff' AND (t.user_last_read_at IS NULL OR m.created_at>t.user_last_read_at))>0 AS unread
      FROM community.web_support_tickets t LEFT JOIN community.web_support_ticket_messages m
      ON t.run_id=m.run_id AND m.ticket_id=t.id
      WHERE t.run_id=${run} AND t.user_id=${numericId(user)}
      GROUP BY t.run_id,t.id ORDER BY t.created_at DESC,t.id DESC LIMIT 50`;
    return rows.map((r) => ({
      id: numericId(r.id),
      ticket_no: numericId(r.ticket_no),
      user_id: user,
      title: r.title,
      category: r.category,
      content: r.content,
      contact: r.contact,
      status: r.status,
      mail_status: r.mail_status,
      mail_error: null,
      user_last_read_at: null,
      staff_last_read_at: null,
      created_at: r.created_at,
      updated_at: r.updated_at,
      messageCount: Number(r.messages),
      hasUnread: Boolean(r.unread),
    }));
  });
}
