import {createError} from 'h3';
import {decideFloorDelete,FORUM_DELETED_STATUS} from '../../utils/forum/ownership.ts';
import {numericId,transaction,type Tx} from './connection.ts';

const missing = (post=false) => createError({statusCode:404,statusMessage:post?'回复不存在':'帖子不存在'});

export function countView(id:number) {
  return transaction('community',async(sql,run)=>{
    const [row]=await sql`UPDATE community.forum_threads SET view_count=view_count+1
      WHERE run_id=${run} AND id=${id} AND status IN ('published','hidden') RETURNING view_count`;
    return row && Number(row.view_count);
  });
}

export function authorPost(id:number) {
  return transaction('community',async(sql,run)=>{
    const [p]=await sql`SELECT p.*,t.status AS thread_status,t.is_locked AS thread_is_locked
      FROM community.forum_posts p JOIN community.forum_threads t ON t.run_id=p.run_id AND t.id=p.thread_id
      WHERE p.run_id=${run} AND p.id=${id}`;
    return p ? {...p,thread_id:numericId(p.thread_id),author_user_id:numericId(p.author_user_id)} : null;
  });
}

export function editThread(user:number,id:number,fields?:{title:string;summary:string;blocks:string;cover:string;tags:string}) {
  return transaction('community', async(sql,run)=>{
    const changes=fields ? sql`title=${fields.title},summary=${fields.summary},content_blocks_json=${fields.blocks},
      cover_image_url=${fields.cover||null},tags_json=${fields.tags}` : sql`status=${FORUM_DELETED_STATUS}`;
    const result=await sql`UPDATE community.forum_threads SET ${changes},updated_at=now()
      WHERE run_id=${run} AND id=${id} AND author_user_id=${user} AND status='published' AND is_locked=0`;
    if (!result.count) throw missing();
  });
}

async function lockThread(sql:Tx,run:string,id:number,reply=false) {
  const [thread]=await sql`SELECT author_user_id,title,is_locked FROM community.forum_threads WHERE run_id=${run}
    AND id=${id} AND status='published' FOR UPDATE`;
  if (!thread) throw missing();
  if (Number(thread.is_locked)) throw createError({statusCode:400,statusMessage:reply?'该帖子已锁定，暂时无法回复':'该帖子已锁定，暂时无法修改'});
}

export function editPost(user:number,id:number,thread:number,fields?:{body:string;blocks:string}) {
  return transaction('community',async(sql,run)=>{
    await lockThread(sql,run,thread);
    const [post]=await sql`SELECT parent_post_id FROM community.forum_posts WHERE run_id=${run} AND id=${id}
      AND thread_id=${thread} AND author_user_id=${user} AND status='published' FOR UPDATE`;
    if (!post) throw missing(true);
    if (fields) {
      await sql`UPDATE community.forum_posts SET body_text=${fields.body},content_blocks_json=${fields.blocks},updated_at=now()
        WHERE run_id=${run} AND id=${id} AND author_user_id=${user}`;
    } else {
      if (post.parent_post_id===null) {
        const [children]=await sql`SELECT count(*) AS n FROM community.forum_posts
          WHERE run_id=${run} AND (root_post_id=${id} OR parent_post_id=${id}) AND id<>${id} AND status='published'`;
        const decision=decideFloorDelete(true,Number(children.n));
        if (!decision.ok) throw createError({statusCode:decision.statusCode,statusMessage:decision.statusMessage});
      }
      await sql`UPDATE community.forum_posts SET status=${FORUM_DELETED_STATUS},updated_at=now()
        WHERE run_id=${run} AND id=${id} AND author_user_id=${user}`;
      await sql`UPDATE community.forum_threads SET reply_count=greatest(0,reply_count-1),updated_at=now()
        WHERE run_id=${run} AND id=${thread}`;
    }
  });
}

export function reply(user:number,thread:number,parent:number,body:string,blocks:string) {
  return transaction('community',async(sql,run)=>{
    await lockThread(sql,run,thread,true);
    let root:number|null=null,author:number|null=null,floor=0;
    if (parent>0) {
      const [row]=await sql`SELECT root_post_id,author_user_id FROM community.forum_posts WHERE run_id=${run}
        AND id=${parent} AND thread_id=${thread} AND status='published'`;
      if (!row) throw createError({statusCode:404,statusMessage:'回复目标不存在'});
      root=numericId(row.root_post_id??parent);
      author=numericId(row.author_user_id);
    } else {
      const [row]=await sql`SELECT coalesce(max(floor_no),0)+1 AS next FROM community.forum_posts
        WHERE run_id=${run} AND thread_id=${thread} AND parent_post_id IS NULL`;
      floor=Number(row.next);
    }
    const [post]=await sql`INSERT INTO community.forum_posts
      (run_id,partition_key,id,thread_id,author_user_id,parent_post_id,root_post_id,floor_no,body_text,content_blocks_json,
       status,like_count,created_at,updated_at)
      VALUES(${run},'runtime',nextval('community.forum_posts_id_seq'),${thread},${user},${parent>0?parent:null},${root},
        ${floor},${body},${blocks},'published',0,now(),now()) RETURNING id`;
    await sql`UPDATE community.forum_threads SET reply_count=reply_count+1,latest_post_at=now(),updated_at=now()
      WHERE run_id=${run} AND id=${thread}`;
    return {id:numericId(post.id),author};
  });
}

export function like(user:number,id:number,post:boolean) {
  return transaction('community',async(sql,run)=>{
    const [target]=post ? await sql`SELECT p.author_user_id,p.thread_id,t.title FROM community.forum_posts p
        JOIN community.forum_threads t ON t.run_id=p.run_id AND t.id=p.thread_id
        WHERE p.run_id=${run} AND p.id=${id} AND p.status='published' AND t.status='published' FOR UPDATE OF p`
      : await sql`SELECT author_user_id,title,id AS thread_id FROM community.forum_threads WHERE run_id=${run}
        AND id=${id} AND status='published' FOR UPDATE`;
    if (!target) throw missing(post);
    const table=post?'community.forum_post_likes':'community.forum_thread_likes';
    const key=sql(post?'post_id':'thread_id');
    const removed=await sql`DELETE FROM ${sql(table)} WHERE run_id=${run} AND ${key}=${id} AND user_id=${user}`;
    const liked=!removed.count;
    if (liked) await sql`INSERT INTO ${sql(table)}(run_id,partition_key,id,${key},user_id,created_at)
      VALUES(${run},'runtime',nextval(${table+'_id_seq'}::regclass),${id},${user},now())`;
    const [count]=await sql`UPDATE ${sql(post?'community.forum_posts':'community.forum_threads')}
      SET like_count=greatest(like_count+${liked?1:-1}::int,0) WHERE run_id=${run} AND id=${id} RETURNING like_count`;
    return {liked,likeCount:Number(count.like_count),title:String(target.title),author:numericId(target.author_user_id),
      threadId:numericId(target.thread_id)};
  });
}

export function favorite(user:number,id:number,enabled:unknown) {
  return transaction('community',async(sql,run)=>{
    const [thread]=await sql`SELECT FROM community.forum_threads WHERE run_id=${run} AND id=${id} AND status='published' FOR UPDATE`;
    if (!thread) throw missing();
    const [current]=await sql`SELECT FROM community.forum_thread_favorites
      WHERE run_id=${run} AND thread_id=${id} AND user_id=${user}`;
    const favorited=enabled===undefined?!current:Boolean(enabled);
    if (favorited && !current) await sql`INSERT INTO community.forum_thread_favorites
      (run_id,partition_key,id,user_id,thread_id,created_at)
      VALUES(${run},'runtime',nextval('community.forum_thread_favorites_id_seq'),${user},${id},now())`;
    if (!favorited && current) await sql`DELETE FROM community.forum_thread_favorites
      WHERE run_id=${run} AND thread_id=${id} AND user_id=${user}`;
    const [count]=await sql`SELECT count(*)::int AS total FROM community.forum_thread_favorites WHERE run_id=${run} AND thread_id=${id}`;
    return {favorited,favoriteCount:count.total};
  });
}

export function mentionedUsers(names:string[]) {
  return transaction('identity',async(sql,run)=>{
    const rows=await sql`SELECT id,username FROM identity.web_user_accounts WHERE run_id=${run}
      AND lower(username) IN ${sql(names.map(n=>n.toLowerCase()))}`;
    return rows.map(row=>({id:numericId(row.id),username:String(row.username)}));
  });
}

export function notify(p:{userId:number;actorUserId?:number|null;title:string;body:string;type:string;messageKey?:string|null;
    messageParams?:Record<string,unknown>|null;threadId?:number|null;postId?:number|null}) {
  return transaction('community',async(sql,run)=>{
    const actor=p.actorUserId||null,thread=p.threadId||null,post=p.postId||null;
    await sql`SELECT pg_advisory_xact_lock(hashtextextended('forum-notice:'||${p.userId}::text,0))`;
    await sql`INSERT INTO community.forum_notifications
      (run_id,partition_key,id,user_id,actor_user_id,type,title,body,message_key,message_params_json,thread_id,post_id,is_read,created_at)
      SELECT ${run},'runtime',nextval('community.forum_notifications_id_seq'),${p.userId},${actor},${p.type},${p.title},${p.body},
        ${p.messageKey||null},${p.messageParams?JSON.stringify(p.messageParams):null},${thread},${post},0,now()
      WHERE NOT EXISTS(SELECT FROM community.forum_notifications WHERE run_id=${run} AND user_id=${p.userId}
        AND actor_user_id IS NOT DISTINCT FROM ${actor} AND type=${p.type} AND thread_id IS NOT DISTINCT FROM ${thread}
        AND post_id IS NOT DISTINCT FROM ${post} AND title=${p.title} AND body=${p.body}
        AND created_at>=localtimestamp-interval '1 day')`;
  });
}
