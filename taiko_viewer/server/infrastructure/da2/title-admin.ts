import {createError} from 'h3';
import {transaction} from './connection.ts';
import type {CustomTitleRow} from '../../utils/custom-titles.ts';

type Fields = {titleName:string; titleKey:string; songId:number; level:number; achievement:string};
type Change = {action:'create';fields:Fields} | {action:'update';id:number;fields:Fields} | {action:'delete';id:number};

export async function changeTitle<T extends object>(actor:{id:number;username:string}, change:Change,
  present:(row:CustomTitleRow)=>T) {
  try {
    return await transaction('admin',async(sql,run)=>{
      const {action}=change;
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
             creator_type,creator_id,creator_name,source,created_at,updated_at)
            VALUES(${run},'runtime',nextval('product.custom_title_seq'),${f.titleName},${f.titleKey},
              ${f.songId},${f.level},${f.achievement},'admin',${String(actor.id)},${actor.username},'admin-web',
              localtimestamp,localtimestamp) RETURNING *`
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
        (run_id,partition_key,actor_type,actor_id,actor_name,source,target_type,target_key,action,before_data,after_data,created_at)
        VALUES(${run},'runtime','admin',${String(actor.id)},${actor.username},'admin-web','custom-title',
          ${String(id)},${action},${before ? JSON.stringify(before) : null}::text::jsonb,
          ${after ? JSON.stringify(after) : null}::text::jsonb,localtimestamp)`;
      return after ?? {ok:true};
    });
  } catch(error) {
    if ((error as {code?:string}).code==='23505') throw createError({statusCode:409,message:'该自定义称号已存在'});
    throw error;
  }
}
