import { createError } from 'h3';
import { createConnection } from 'node:net';
import { numericId, transaction } from './connection.ts';
import type { AnnualJobRow } from '../../services/account/annual-summary/types.ts';

type Players = Record<string,[string,number]>;
type Projection = { run:string; owners:Players };
let pending:Promise<Projection>|undefined;

function fetchArchiveOwners() {
  return new Promise<Projection>((resolve,reject)=>{
    const chunks:Buffer[]=[];
    const socket=createConnection('/run/taiko-da2-dashboard.sock',()=>socket.write('A'));
    socket.setTimeout(20000,()=>socket.destroy(Error('Archive search timed out')));
    socket.on('data',part=>chunks.push(part));
    socket.once('error',reject);
    socket.once('end',()=>{
      try {
        const payload=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!payload.run || !payload.owners) throw Error('Incomplete archive search');
        resolve(payload);
      } catch (error) { reject(error); }
    });
  });
}

export async function archivePlayers(run:string) {
  const data=await (pending ||= fetchArchiveOwners().finally(()=>{pending=undefined;}));
  if (run!==data.run) throw Error('Different archive revisions');
  return data.owners;
}

export const archive = {
  bindings() {
    return transaction('identity',async(sql,run)=>sql`
      SELECT b.id::text,b.user_id::text,b.taiko_id,a.username
      FROM identity.web_taiko_bindings b JOIN identity.web_user_accounts a
        ON a.run_id=b.run_id AND a.id=b.user_id
      WHERE b.run_id=${run} ORDER BY b.updated_at DESC LIMIT 1000`);
  },
  owner(userId:number,bindingId:number) {
    return transaction('identity',async(sql,run)=>{
      const [record]=await sql`SELECT taiko_id FROM identity.web_taiko_bindings
        WHERE run_id=${run} AND id=${numericId(bindingId)} AND user_id=${numericId(userId)}`;
      return record?.taiko_id;
    });
  },
  latest() {
    return transaction('annual', async(sql,run)=>{
      const rows=await sql`SELECT DISTINCT ON (s.user_id,s.binding_id) id,user_id::text,binding_id::text,
        generated_at AT TIME ZONE 'Asia/Shanghai' AS generated
        FROM annual.web_annual_summaries s WHERE run_id=${run} AND version_key='annual_2026'
        ORDER BY s.user_id,s.binding_id,created_at DESC,generated_at DESC,id DESC`;
      return {run, summaries:new Map(rows.map(row=>[row.user_id+'/'+row.binding_id,row]))};
    });
  },
  read(id:string,kind:'summary_gzip'|'events_gzip'|'my_don_png') {
    return transaction('annual',async(sql,run)=>{
      const [row]=await sql`SELECT s.id,s.schema_version,s.data_mode,s.binding_id::text,s.user_id::text,
        c.${sql(kind)} AS bytes,d.distribution
        FROM annual.web_annual_summaries s
        LEFT JOIN annual.archive_content c ON c.run_id=s.run_id AND c.summary_id=s.id
        LEFT JOIN annual.archive_distribution d ON d.run_id=s.run_id
        WHERE s.run_id=${run} AND s.id=${id}`;
      if (!row) return null;
      return {run,id:String(row.id),schemaVersion:Number(row.schema_version),mode:row.data_mode,
        userId:numericId(row.user_id),bindingId:numericId(row.binding_id),
        bytes:row.bytes as Buffer|null,distribution:row.distribution};
    });
  },
  job(query:{id:string}|{userId:number;bindingId:number}) {
    return transaction('annual',async(sql,run)=>{
      const criteria='id' in query ? sql`id=${query.id}`
        : sql`user_id=${numericId(query.userId)} AND binding_id=${numericId(query.bindingId)}
          AND version_key='annual_2026' AND status IN ('queued','running')`;
      const [row]=await sql`SELECT id,job_type,status,version_key,summary_id,poster_id,parameters_json,
        error_code,error_message,progress_stage,progress_percent,progress_detail,
        started_at AT TIME ZONE 'Asia/Shanghai' AS started_at,
        completed_at AT TIME ZONE 'Asia/Shanghai' AS completed_at,
        created_at AT TIME ZONE 'Asia/Shanghai' AS created_at,
        updated_at AT TIME ZONE 'Asia/Shanghai' AS updated_at
        FROM annual.web_annual_summary_jobs WHERE run_id=${run} AND job_type='build'
        AND ${criteria} ORDER BY created_at DESC LIMIT 1`;
      return row ? row as AnnualJobRow : null;
    });
  },
  revoke(userId:number,shareId:string) {
    return transaction('annual',async(sql,run)=>{
      const owner=String(numericId(userId));
      await sql`SELECT set_config('taiko.archive_owner',${owner},true),set_config('taiko.archive_share',${shareId},true)`;
      const [row]=await sql`SELECT status FROM annual.web_annual_shares
        WHERE run_id=${run} AND user_id=${owner} AND id=${shareId} FOR UPDATE`;
      if (!row) throw createError({ statusCode:404,statusMessage:'公开分享不存在' });
      if (row.status==='active') {
        const changed=await sql`UPDATE annual.web_annual_shares SET status='revoked',
          revoked_at=localtimestamp,updated_at=localtimestamp
          WHERE run_id=${run} AND id=${shareId} AND user_id=${owner} RETURNING id`;
        if (!changed.length) throw Error('Share not revoked');
      }
      await sql`DELETE FROM annual.web_annual_posters
        WHERE run_id=${run} AND share_id=${shareId} AND user_id=${owner}`;
      return {ok:true};
    });
  },
  remove(operator:string,id:string) {
    return transaction('annual',async(sql,run)=>{
      await sql`SELECT set_config('taiko.archive_operator',${operator},true),set_config('taiko.archive_summary',${id},true)`;
      const rows=await sql`DELETE FROM annual.web_annual_summaries s WHERE run_id=${run} AND id=${id} RETURNING id`;
      if (!rows.length) throw createError({statusCode:404,statusMessage:'年度总结不存在'});
      return {deleted:true};
    });
  },
  moderate(admin:string,id:string,status:'hidden'|'published') {
    return transaction('annual',async(sql,run)=>{
      await sql`SELECT set_config('taiko.archive_admin',${admin},true),set_config('taiko.archive_reaction',${id},true)`;
      const rows=await sql`UPDATE annual.web_annual_poster_reactions SET status=${status},
        updated_at=localtimestamp WHERE run_id=${run} AND id=${id} RETURNING id`;
      return rows.length;
    });
  }
};
