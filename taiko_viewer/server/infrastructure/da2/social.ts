import type { NotificationRow } from '../../internal/forum/shared.ts';
import { numericId, transaction } from './connection.ts';

export async function marks(kind: 'favorite' | 'thread' | 'post', user: number, ids: number[]) {
  const table = { favorite: 'forum_thread_favorites', thread: 'forum_thread_likes', post: 'forum_post_likes' }[kind];
  const column = kind === 'post' ? 'post_id' : 'thread_id';
  return transaction('community', async (sql, run) => {
    const rows = await sql`SELECT ${sql(column)} AS id FROM ${sql('community.' + table)}
      WHERE run_id=${run} AND user_id=${numericId(user)} AND ${sql(column)} IN ${sql(ids.map(numericId))}`;
    return new Set(rows.map((r) => numericId(r.id)));
  });
}

export function unread(user: number, mark?: number[]) {
  return transaction('community', async (sql, run) => {
    const id = numericId(user);
    if (mark) {
      await sql`UPDATE community.forum_notifications SET is_read=1
        WHERE run_id=${run} AND user_id=${id} AND is_read=0
        ${mark.length ? sql`AND id IN ${sql(mark.map(numericId))}` : sql``}`;
    }
    const [row] = await sql`SELECT count(*)::int AS n FROM community.forum_notifications n
      WHERE n.run_id=${run} AND n.user_id=${id} AND n.is_read=0 AND NOT EXISTS (
       SELECT FROM community.forum_user_blocks b WHERE b.run_id=n.run_id AND b.user_id=n.user_id
         AND b.blocked_user_id=n.actor_user_id)`;
    return Number(row.n);
  });
}

export function notifications(user: number, limit: number, offset: number) {
  return transaction('community', async (sql, run) => {
    const visible = sql`FROM community.forum_notifications n WHERE n.run_id=${run} AND n.user_id=${numericId(user)}
      AND NOT EXISTS (SELECT FROM community.forum_user_blocks b WHERE b.run_id=n.run_id
        AND b.user_id=n.user_id AND b.blocked_user_id=n.actor_user_id)`;
    const [total] = await sql`SELECT count(*)::int AS total ${visible}`;
    const data = await sql`SELECT n.*,n.created_at AT TIME ZONE 'Asia/Shanghai' AS stamp ${visible}
      ORDER BY is_read,id DESC LIMIT ${limit} OFFSET ${offset}`;
    const optional = (n: unknown) => (n == null ? null : numericId(n));
    const rows: NotificationRow[] = data.map((r) => ({
      id: numericId(r.id), user_id: numericId(r.user_id), actor_user_id: optional(r.actor_user_id),
      thread_id: optional(r.thread_id), post_id: optional(r.post_id), title: r.title, body: r.body, type: r.type,
      message_key: r.message_key, message_params_json: r.message_params_json, is_read: Number(r.is_read),
      created_at: r.stamp,
    }));
    return { total: Number(total.total), rows };
  });
}

export async function badges(ids: number[]) {
  const keys = ids.map(numericId);
  const roles = await transaction('community', async (sql, run) => {
    const rows = await sql`SELECT user_id,role FROM community.forum_user_profiles p
      JOIN community.partition v USING (run_id,partition_key)
      WHERE run_id=${run} AND user_id IN ${sql(keys)} AND v.status='verified'`;
    return new Map(rows.map((r) => [numericId(r.user_id), String(r.role || 'user')] as const));
  });
  return transaction('identity', async (sql, run) => {
    const rows = await sql`SELECT a.id,a.username,a.avatar_url,b.taiko_id,b.verified_title,b.verified_titleplate_id
      FROM identity.web_user_accounts a JOIN identity.partition v USING(run_id,partition_key)
      LEFT JOIN (identity.web_taiko_bindings b JOIN identity.partition p
        ON p.run_id=b.run_id AND p.partition_key=b.partition_key AND p.status='verified')
        ON b.run_id=a.run_id AND b.user_id=a.id AND b.is_current=1
      WHERE a.run_id=${run} AND v.status='verified' AND a.id IN ${sql(keys)}`;
    if (new Set(rows.map((r) => r.id)).size !== rows.length) throw Error('Ambiguous current bindings');
    return rows.map((r) => ({
      id: numericId(r.id), username: r.username, avatar_url: r.avatar_url, role: roles.get(numericId(r.id)),
      taiko_id: r.taiko_id, verified_title: r.verified_title, verified_titleplate_id: r.verified_titleplate_id,
    }));
  });
}

export function interactionStats(id: number) {
  return transaction('community', async (sql, run) => {
    const user = numericId(id);
    const [s] = await sql`SELECT
      (SELECT count(*)::int FROM community.forum_threads WHERE run_id=${run} AND author_user_id=${user} AND status='published') AS threads,
      (SELECT count(DISTINCT thread_id)::int FROM community.forum_posts WHERE run_id=${run} AND author_user_id=${user} AND status='published') AS replies,
      (SELECT count(*)::int FROM community.forum_thread_favorites WHERE run_id=${run} AND user_id=${user}) AS favorites,
      (SELECT count(*)::int FROM community.forum_thread_history WHERE run_id=${run} AND user_id=${user}) AS history,
      (SELECT count(*)::int FROM community.forum_user_follows WHERE run_id=${run} AND followed_user_id=${user}) AS followers,
      (SELECT count(*)::int FROM community.forum_user_follows WHERE run_id=${run} AND follower_user_id=${user}) AS following,
      (SELECT count(*)::int FROM community.forum_user_blocks WHERE run_id=${run} AND user_id=${user}) AS blocked`;
    return { threadCount: s.threads, repliedThreadCount: s.replies, favoriteCount: s.favorites,
      historyCount: s.history, followerCount: s.followers, followingCount: s.following, blockedCount: s.blocked };
  });
}

export function relationship(id: number, other: number) {
  return transaction('community', async (sql, run) => {
    const user = numericId(id), target = numericId(other);
    const [r] = await sql`SELECT
      EXISTS(SELECT FROM community.forum_user_follows WHERE run_id=${run} AND follower_user_id=${user} AND followed_user_id=${target}) AS following,
      EXISTS(SELECT FROM community.forum_user_follows WHERE run_id=${run} AND follower_user_id=${target} AND followed_user_id=${user}) AS follower,
      EXISTS(SELECT FROM community.forum_user_blocks WHERE run_id=${run} AND user_id=${user} AND blocked_user_id=${target}) AS blocked,
      EXISTS(SELECT FROM community.forum_user_blocks WHERE run_id=${run} AND user_id=${target} AND blocked_user_id=${user}) AS blocked_by`;
    return { isSelf: false, isFollowing: r.following, isFollowedBy: r.follower, isBlocked: r.blocked, isBlockedBy: r.blocked_by };
  });
}

export function relationshipPage(user: number, scope: string, limit: number, offset: number) {
  const id = numericId(user);
  return transaction('community', async (sql, run) => {
    const blocked = scope === 'blocked';
    const following = scope === 'following';
    const table = blocked ? 'forum_user_blocks' : 'forum_user_follows';
    const owner = blocked ? 'user_id' : following ? 'follower_user_id' : 'followed_user_id';
    const peer = blocked ? 'blocked_user_id' : following ? 'followed_user_id' : 'follower_user_id';
    const clause = sql`FROM ${sql('community.' + table)} f WHERE f.run_id=${run} AND f.${sql(owner)}=${id}`;
    const count = await sql`SELECT count(*)::int AS n ${clause}`;
    const mutual = blocked ? sql`false` : sql`EXISTS(SELECT FROM community.forum_user_follows r
        WHERE r.run_id=${run} AND r.${sql(peer)}=${id} AND r.${sql(owner)}=f.${sql(peer)})`;
    const data = await sql`SELECT f.${sql(peer)} AS peer, f.created_at AT TIME ZONE 'Asia/Shanghai' AS at,
      ${mutual} AS mutual ${clause} ORDER BY f.created_at DESC, peer DESC LIMIT ${limit} OFFSET ${offset}`;
    return {
      rows: data.map(row => ({user_id:numericId(row.peer),created_at:row.at as Date})),
      countRows: [{total:Number(count[0].n)}],
      mutualSet: new Set(data.filter(row => row.mutual).map(row => numericId(row.peer))),
    };
  });
}
