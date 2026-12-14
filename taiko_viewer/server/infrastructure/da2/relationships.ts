import {createError} from 'h3';
import {transaction,numericId} from './connection.ts';
import {identity} from './identity.ts';
import {relationship} from './social.ts';

export async function changeRelationship(user:number,target:number,kind:'follow'|'block',enabled:boolean){
  if(numericId(user)===numericId(target)) throw createError({statusCode:400});
  if(!await identity.exists(target)) throw createError({statusCode:404,statusMessage:'用户不存在'});
  await transaction('community',async(sql,run)=>{
    // Serialize both directions, including an attempted follow racing a block.
    const key=[run,Math.min(user,target),Math.max(user,target)].join('/');
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`;
    const pair=sql`run_id=${run} AND ((user_id=${user} AND blocked_user_id=${target})
      OR (user_id=${target} AND blocked_user_id=${user}))`;
    if(kind==='follow'){
      if((await sql`SELECT 1 FROM community.forum_user_blocks WHERE ${pair}`).length)
        throw createError({statusCode:400,statusMessage:'当前拉黑关系下无法关注该用户'});
      const where=sql`run_id=${run} AND follower_user_id=${user} AND followed_user_id=${target}`;
      if(enabled) await sql`INSERT INTO community.forum_user_follows
        (run_id,partition_key,id,follower_user_id,followed_user_id,created_at)
        SELECT ${run},'runtime',nextval('community.activity_seq'),${user},${target},localtimestamp
        WHERE NOT EXISTS(SELECT FROM community.forum_user_follows WHERE ${where})`;
      else await sql`DELETE FROM community.forum_user_follows WHERE ${where}`;
    } else if(enabled){
      await sql`INSERT INTO community.forum_user_blocks(run_id,partition_key,id,user_id,blocked_user_id,created_at)
        SELECT ${run},'runtime',nextval('community.activity_seq'),${user},${target},localtimestamp
        WHERE NOT EXISTS(SELECT FROM community.forum_user_blocks WHERE ${pair} AND user_id=${user})`;
      await sql`DELETE FROM community.forum_user_follows WHERE run_id=${run} AND
        ((follower_user_id=${user} AND followed_user_id=${target}) OR
         (follower_user_id=${target} AND followed_user_id=${user}))`;
    } else await sql`DELETE FROM community.forum_user_blocks WHERE ${pair} AND user_id=${user}`;
  });
  return {ok:true,relationship:await relationship(user,target)};
}
