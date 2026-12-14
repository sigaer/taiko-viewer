import type { ForumProfileRow, ThreadRow, PostRow } from '../../internal/forum/shared.ts';
import { numericId, transaction, type Tx } from './connection.ts';

export function forumProfile(user: number) {
  return transaction('community', async (sql, run): Promise<ForumProfileRow> => {
    const [row] = await sql`SELECT role,record_history_enabled FROM community.forum_user_profiles
      WHERE run_id=${run} AND user_id=${numericId(user)}`;
    return {
      user_id: user,
      role: row?.role ?? 'user',
      record_history_enabled: Number(row?.record_history_enabled ?? true),
    };
  });
}

export function blockedAuthors(user: number) {
  return transaction('community', async (sql, run) => {
    const rows = await sql`SELECT blocked_user_id FROM community.forum_user_blocks
      WHERE run_id=${run} AND user_id=${numericId(user)}`;
    return new Set(rows.map((row) => numericId(row.blocked_user_id)));
  });
}

export function leaderboard() {
  return transaction('community', async (sql, run) => {
    const rows = await sql`SELECT author_user_id,count(*)::int AS threads,sum(like_count) AS likes
      FROM community.forum_threads WHERE run_id=${run} AND status='published'
      AND created_at>=localtimestamp-interval '30 days' GROUP BY author_user_id
      ORDER BY threads DESC,likes DESC,author_user_id LIMIT 6`;
    return rows.map((r) => ({
      author_user_id: numericId(r.author_user_id),
      threadCount: r.threads,
      likeCount: Number(r.likes),
    }));
  });
}

export function highlightedTags() {
  return transaction(
    'community',
    (sql, run) => sql<{ tags_json: string | null }[]>`SELECT tags_json
    FROM community.forum_threads WHERE run_id=${run} AND status='published'
    ORDER BY is_featured DESC,updated_at DESC,id DESC LIMIT 40`,
  );
}

function columns(sql: Tx) {
  return sql`t.*,s.slug AS section_slug,s.name AS section_name,s.icon AS section_icon,s.accent_color AS section_accent_color,
    t.latest_post_at AT TIME ZONE 'Asia/Shanghai' AS latest_stamp,
    t.created_at AT TIME ZONE 'Asia/Shanghai' AS created_stamp,t.updated_at AT TIME ZONE 'Asia/Shanghai' AS updated_stamp`;
}

function thread(r: Record<string, any>): ThreadRow {
  return {
    ...r,
    id: numericId(r.id),
    author_user_id: numericId(r.author_user_id),
    section_id: numericId(r.section_id),
    is_featured: Number(r.is_featured),
    latest_post_at: r.latest_stamp,
    created_at: r.created_stamp,
    updated_at: r.updated_stamp,
  } as ThreadRow;
}

type Filter = {
  section: string;
  kind: string;
  keyword: string;
  song: number;
  difficulty: number;
  sort: string;
  viewer?: number;
  hidden: boolean;
  scope: string;
  limit: number;
  offset: number;
};

export function threadPage(f: Filter) {
  return transaction('community', async (sql, run) => {
    const viewer = f.viewer ? numericId(f.viewer) : null;
    if (f.scope && !viewer) throw Error('Forum scope requires a session');
    const join =
      f.scope === 'replied'
        ? sql`JOIN (SELECT thread_id,max(created_at) AS stamp FROM community.forum_posts
        WHERE run_id=${run} AND author_user_id=${viewer} AND status='published' GROUP BY thread_id) a ON a.thread_id=t.id`
        : f.scope === 'favorites'
          ? sql`JOIN community.forum_thread_favorites a ON a.run_id=t.run_id AND a.thread_id=t.id AND a.user_id=${viewer}`
          : f.scope === 'history'
            ? sql`JOIN community.forum_thread_history a ON a.run_id=t.run_id AND a.thread_id=t.id AND a.user_id=${viewer}`
            : sql``;
    const from = sql`FROM community.forum_threads t JOIN community.forum_sections s ON s.run_id=t.run_id AND s.id=t.section_id
      ${join} WHERE t.run_id=${run} AND (t.status='published' ${
        f.hidden && viewer
          ? sql`OR (t.status='hidden' AND EXISTS(
        SELECT FROM community.forum_user_profiles p WHERE p.run_id=t.run_id AND p.user_id=${viewer} AND p.role IN ('admin','moderator')))`
          : sql``
      })
      ${f.section ? sql`AND s.slug=${f.section}` : sql``}
      ${f.kind ? sql`AND t.thread_type=${f.kind}` : sql``}
      ${f.keyword ? sql`AND t.title ILIKE ${'%' + f.keyword + '%'}` : sql``}
      ${f.song > 0 ? sql`AND t.song_id=${f.song}` : sql``}
      ${f.difficulty > 0 && f.difficulty <= 5 ? sql`AND t.difficulty_type=${f.difficulty}` : sql``}
      ${f.scope === 'mine' ? sql`AND t.author_user_id=${viewer}` : sql``}
      ${f.sort === 'hot' ? sql`AND t.created_at>=localtimestamp-interval '7 days'` : sql``}
      ${
        viewer
          ? sql`AND NOT EXISTS(SELECT FROM community.forum_user_blocks b WHERE b.run_id=t.run_id
        AND b.user_id=${viewer} AND b.blocked_user_id=t.author_user_id)`
          : sql``
      }`;
    const order =
      f.scope === 'replied'
        ? sql`a.stamp DESC`
        : f.scope === 'favorites'
          ? sql`a.created_at DESC`
          : f.scope === 'history'
            ? sql`a.viewed_at DESC`
            : sql`t.is_pinned DESC, ${
                f.sort === 'hot'
                  ? sql`(t.reply_count*4+t.like_count*2+t.view_count/20) DESC,`
                  : f.sort === 'featured'
                    ? sql`t.is_featured DESC,`
                    : sql``
              } t.latest_post_at DESC NULLS LAST`;
    const [count] = await sql`SELECT count(*)::int AS total ${from}`;
    const rows =
      await sql`SELECT ${columns(sql)} ${from} ORDER BY ${order},t.id DESC LIMIT ${f.limit} OFFSET ${f.offset}`;
    return { total: Number(count.total), rows: rows.map(thread) };
  });
}

export function discussion(id: number, viewer?: number) {
  return transaction('community', async (sql, run) => {
    const [row] = await sql`SELECT ${columns(sql)} FROM community.forum_threads t
      JOIN community.forum_sections s ON s.run_id=t.run_id AND s.id=t.section_id
      WHERE t.run_id=${run} AND t.id=${numericId(id)} AND (t.status='published'
      OR (t.status='hidden' AND EXISTS(SELECT FROM community.forum_user_profiles p WHERE p.run_id=t.run_id
        AND p.user_id=${viewer ? numericId(viewer) : null} AND p.role IN ('admin','moderator'))))`;
    if (!row) return null;
    const data =
      await sql`SELECT p.*,created_at AT TIME ZONE 'Asia/Shanghai' AS stamp FROM community.forum_posts p
      WHERE run_id=${run} AND thread_id=${id} AND status='published'
      ORDER BY CASE WHEN parent_post_id IS NULL THEN floor_no ELSE 1000000+id END,created_at,id`;
    const opt = (v: unknown) => (v == null ? null : numericId(v));
    const posts = data.map(
      (p) =>
        ({
          ...p,
          id: numericId(p.id),
          thread_id: id,
          author_user_id: numericId(p.author_user_id),
          parent_post_id: opt(p.parent_post_id),
          root_post_id: opt(p.root_post_id),
          created_at: p.stamp,
        }) as PostRow,
    );
    return { row: thread(row), posts };
  });
}

export function authorThreads(user:number) {
  return transaction('community',async(sql,run)=>{
    const rows=await sql`SELECT ${columns(sql)} FROM community.forum_threads t JOIN community.forum_sections s
      ON s.run_id=t.run_id AND s.id=t.section_id
      WHERE t.run_id=${run} AND t.author_user_id=${numericId(user)} AND t.status='published'
      ORDER BY t.latest_post_at DESC,t.id DESC LIMIT 6`;
    return rows.map(thread);
  });
}
