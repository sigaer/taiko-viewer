import {createError} from 'h3';
import {transaction} from './connection.ts';

export async function drawGuessSnapshot<RecordType>() {
  return transaction('control', async (sql,run)=>{
    const [game]=await sql`SELECT next_id,revision,(SELECT count(*) FROM jsonb_object_keys(players)) AS players,
      coalesce((SELECT jsonb_agg(record ORDER BY id) FROM control.draw_guess_record WHERE run_id=${run}),'[]'::jsonb) AS records
      FROM control.draw_guess_game WHERE run_id=${run}`;
    if (!game || !Array.isArray(game.records)) throw Error('Missing draw-guess data');
    return {records:game.records as RecordType[], revision:String(game.revision), next_id:game.next_id, players:Number(game.players)};
  });
}

export async function drawGuessImage(id:number) {
  return transaction('control',async(sql,run)=>{
    const [row]=await sql`SELECT image FROM control.draw_guess_record WHERE run_id=${run} AND id=${id}`;
    if (!row) throw createError({statusCode:404,message:'题目不存在'});
    return {buffer:Buffer.from(row.image),contentType:'image/png'};
  });
}

export async function saveDrawing(action:'create'|'update'|'delete', revision:string,
  record:{id:number}, image:Buffer|null) {
  return transaction('control',async(sql,run)=>{
    const [game]=await sql`UPDATE control.draw_guess_game SET revision=revision+1,
      next_id=next_id+${action==='create'?1:0} WHERE run_id=${run} AND revision=${revision}
      RETURNING next_id`;
    if (!game) throw createError({statusCode:409,message:'题库已有更新，请刷新后重试'});
    const id=record.id;
    if (action==='create') {
      if (!image || game.next_id!==id+1) throw Error('Invalid new drawing');
      await sql`INSERT INTO control.draw_guess_record(run_id,id,record,image)
        VALUES(${run},${id},${sql.json(record)},${image})`;
      return;
    }
    const before=await sql`INSERT INTO control.draw_guess_history(run_id,revision,record,image)
      SELECT run_id,${revision},record,image FROM control.draw_guess_record WHERE run_id=${run} AND id=${id}`;
    if (before.count!==1) throw createError({statusCode:404,message:'题目不存在'});
    if (action==='delete') {
      await sql`DELETE FROM control.draw_guess_record WHERE run_id=${run} AND id=${id}`;
    } else {
      await sql`UPDATE control.draw_guess_record SET record=${sql.json(record)},image=coalesce(${image}::bytea,image)
        WHERE run_id=${run} AND id=${id}`;
    }
  });
}
