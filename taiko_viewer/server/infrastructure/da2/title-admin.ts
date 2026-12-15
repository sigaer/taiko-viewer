import {createError} from 'h3';
import {transaction} from './connection.ts';
import type {CustomTitleRow} from '../../utils/custom-titles.ts';

type Fields = {titleName:string; titleKey:string; songId:number; level:number; achievement:string};
export type BotTitleCreator = {
  kind: 'bot-user';
  id: string;
  username: string;
  groupId: string | null;
  groupName: string | null;
};
type Change = {action:'create';fields:Fields} | {action:'update';id:number;fields:Fields} | {action:'delete';id:number};

export async function changeTitle<T extends object>(actor:{id:number;username:string} | BotTitleCreator, change:Change,
  present:(row:CustomTitleRow)=>T) {
  try {
    return await transaction('admin',async(sql,run)=>{
      const {action}=change;
      const bot = 'kind' in actor ? actor : null;
      const creatorType = bot ? 'bot-user' : 'admin';
      const source = bot ? 'bot-custom-title' : 'admin-web';
      if (bot) {
        if (action !== 'create') throw createError({ statusCode: 403 });
        // Serialize the first insertion too, when no prior audit row exists to lock.
        await sql`SELECT pg_advisory_xact_lock(hashtextextended(${run + '/bot-custom-title/' + bot.id}, 0))`;
        const [previous] = await sql`SELECT floor(extract(epoch FROM localtimestamp - created_at)) AS elapsed
          FROM admin.web_admin_action_logs
          WHERE run_id=${run} AND source='bot-custom-title' AND action='create' AND actor_id=${bot.id}
          ORDER BY created_at DESC, id DESC LIMIT 1`;
        if (previous && Number(previous.elapsed) < 30) {
          throw createError({statusCode:429, message:`操作太快啦，请在 ${30 - Number(previous.elapsed)} 秒后再添加称号。`});
        }
      }
      const current=change.action==='create' ? null : (await sql`SELECT * FROM product.taiko_custom_titles
        WHERE run_id=${run} AND id=${change.id} FOR UPDATE`)[0];
      if (!current && action!=='create') throw createError({statusCode:404,message:'未找到该自定义称号'});
      const before=current ? present(current as CustomTitleRow) : null;
      let after:T|null=null;
      let id=current?.id;
      if (change.action==='delete') {
        await sql`DELETE FROM identity.web_taiko_binding_mydon_showcase_titles
          WHERE run_id=${run} AND title_name=${current!.title_name}`;
        await sql`DELETE FROM product.taiko_custom_titles WHERE run_id=${run} AND id=${id}`;
      } else {
        const f=change.fields;
        const [row]=change.action==='create'
          ? await sql`INSERT INTO product.taiko_custom_titles
            (run_id,partition_key,id,title_name,title_key,song_id,difficulty_level,achievement_type,
             creator_type,creator_id,creator_name,source,group_id,group_name,created_at,updated_at)
            VALUES(${run},'runtime',nextval('product.custom_title_seq'),${f.titleName},${f.titleKey},
              ${f.songId},${f.level},${f.achievement},${creatorType},${String(actor.id)},${actor.username},${source},
              ${bot?.groupId ?? null},${bot?.groupName ?? null},localtimestamp,localtimestamp) RETURNING *`
          : await sql`UPDATE product.taiko_custom_titles SET title_name=${f.titleName},title_key=${f.titleKey},
              song_id=${f.songId},difficulty_level=${f.level},achievement_type=${f.achievement},updated_at=localtimestamp
            WHERE run_id=${run} AND id=${id} RETURNING *`;
        if (current && current.title_name!==f.titleName)
          await sql`UPDATE identity.web_taiko_binding_mydon_showcase_titles SET title_name=${f.titleName}
            WHERE run_id=${run} AND title_name=${current.title_name}`;
        id=row.id;
        after=present(row as CustomTitleRow);
      }
      await sql`INSERT INTO admin.web_admin_action_logs
        (run_id,partition_key,actor_type,actor_id,actor_name,source,target_type,target_key,action,before_data,after_data,extra_data,created_at)
        VALUES(${run},'runtime',${creatorType},${String(actor.id)},${actor.username},${source},'custom-title',
          ${String(id)},${action},${before ? JSON.stringify(before) : null}::text::jsonb,
          ${after ? JSON.stringify(after) : null}::text::jsonb,
          ${bot ? JSON.stringify({group_id:bot.groupId, group_name:bot.groupName}) : null}::text::jsonb,localtimestamp)`;
      return after ?? {ok:true};
    });
  } catch(error) {
    if ((error as {code?:string}).code==='23505') throw createError({statusCode:409,message:'该自定义称号已存在'});
    throw error;
  }
}
