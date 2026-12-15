import type { TaikoAdminUser } from '../../utils/admin/auth';
import { createError } from 'h3';
import { command } from './commands.ts';
import { numericId } from './connection.ts';
import { forumProfile } from './discussion.ts';

export function publish(
  user: number,
  request: unknown,
  p: {
    section: number;
    kind: string;
    title: string;
    summary: string;
    blocks: string;
    cover: string;
    tags: string;
    song: number | null;
    difficulty: number | null;
    level: number | null;
  },
) {
  return command('community', user, request, 'publish', p, async (sql, run) => {
    const [row] = await sql`INSERT INTO community.forum_threads
      (run_id,partition_key,id,section_id,author_user_id,thread_type,title,summary,content_blocks_json,
       cover_image_url,tags_json,song_id,difficulty_type,level,status,is_featured,is_pinned,is_locked,
       view_count,like_count,reply_count,latest_post_at,created_at,updated_at)
      SELECT ${run},'runtime',nextval('community.thread_seq'),s.id,${user},${p.kind},${p.title},${p.summary},
        ${p.blocks},${p.cover || null},${p.tags},${p.song},${p.difficulty},${p.level},'published',false,0,0,0,0,0,now(),now(),now()
      FROM community.forum_sections s WHERE s.run_id=${run} AND s.id=${numericId(p.section)}
      AND (${p.kind}<>'official' OR EXISTS(SELECT FROM community.forum_user_profiles WHERE run_id=${run}
        AND user_id=${user} AND role IN ('moderator','admin'))) RETURNING id`;
    if (!row) throw createError({ statusCode: 403 });
    return numericId(row.id);
  });
}

export async function moderate(
  user: number | null,
  request: unknown,
  domain: 'community' | 'ugc',
  target: number,
  action: string,
  enabled: boolean,
  reason: string,
  remoteAdmin?: TaikoAdminUser,
) {
  // Only the authenticated management service supplies this principal. A remote
  // UGC administrator may have no local forum profile or linked account.
  const admin = domain === 'ugc' ? remoteAdmin : undefined;
  if (!admin && (!user || !['admin', 'moderator'].includes((await forumProfile(user)).role)))
    throw createError({ statusCode: 403 });
  const id = numericId(target);
  const actor = admin ? numericId(admin.id) : numericId(user);
  return command(domain, actor, request, admin ? 'admin.moderate' : 'moderate', [id, action, enabled, reason], async (sql, run) => {
    if (domain === 'community') {
      const change =
        action === 'hide'
          ? sql`status=${enabled ? 'hidden' : 'published'}`
          : action === 'pin'
            ? sql`is_pinned=${Number(enabled)}`
            : action === 'lock'
              ? sql`is_locked=${Number(enabled)}`
              : action === 'feature'
                ? sql`is_featured=${enabled}`
                : null;
      if (!change) throw createError({ statusCode: 400 });
      const changed = await sql`UPDATE community.forum_threads SET ${change},updated_at=now()
        WHERE run_id=${run} AND id=${id} AND status IN ('published','hidden')`;
      if (changed.count !== 1) throw createError({ statusCode: 404 });
      await sql`INSERT INTO community.forum_moderation_logs(run_id,partition_key,id,thread_id,operator_user_id,action,reason,created_at)
        VALUES(${run},'runtime',nextval('community.review_seq'),${id},${user},${action + (enabled ? ':on' : ':off')},${reason || null},now())`;
    } else {
      if (action !== 'hide' && action !== 'restore') throw createError({ statusCode: 400 });
      const hiding = action === 'hide';
      const changed =
        await sql`UPDATE ugc.chart_tips SET status=${hiding ? 'hidden' : 'active'},updated_at=now()
        WHERE run_id=${run} AND tip_id=${id} AND status=${hiding ? 'active' : 'hidden'}`;
      if (changed.count !== 1) throw createError({ statusCode: 409 });
      if (hiding)
        await sql`UPDATE ugc.chart_tip_reports SET status='resolved',resolved_at=now(),resolved_by_user_id=${user}
        WHERE run_id=${run} AND tip_id=${id} AND status='pending'`;
      await sql`INSERT INTO ugc.chart_ugc_moderation_logs(run_id,partition_key,id,target_type,target_id,operator_user_id,action,reason,created_at)
        VALUES(${run},'runtime',nextval('ugc.review_seq'),'tip',${id},${user},${action},${reason || null},now())`;
    }
    return id;
  });
}
