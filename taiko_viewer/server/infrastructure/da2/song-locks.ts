import {createError} from 'h3';
import {numericId, transaction} from './connection.ts';

export function readSongLocks(user:number,source:string) {
  return transaction('identity', async sql => {
    const rows=await sql`SELECT song_no,level FROM identity.song_locks(${numericId(user)},${source})`;
    return new Set(rows.map(row=>`${row.song_no}:${row.level}`));
  });
}

export function setSongLock(user:number,binding:{id:number;taiko_id:string},song:number,level:number,locked:boolean) {
  return transaction('identity',async sql=>{
    await sql`SET LOCAL lock_timeout='5s'`;
    const [result]=await sql`SELECT identity.song_lock(${numericId(user)},${numericId(binding.id)},
      ${binding.taiko_id},${song},${level},${locked}) AS current_binding`;
    if (!result.current_binding) throw createError({statusCode:409,statusMessage:'绑定已变更，请重新加载'});
    return {locked};
  });
}
