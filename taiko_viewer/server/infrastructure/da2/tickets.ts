import {createError} from 'h3';
import {command} from './commands.ts';
import {transaction, numericId} from './connection.ts';
import type {SupportTicketRow, SupportTicketMessageRow} from '../../utils/support.ts';

type Input = Pick<SupportTicketRow, 'title'|'category'|'content'|'contact'>;
const missing = () => createError({statusCode:404,statusMessage:'工单不存在'});

// No transport is started by the database transaction. A pending ticket never implies delivery.
export function createTicket(user:number, payload:Input, request:unknown) {
  return command('community',user,request,'support.create',payload,async(sql,run)=>{
    const [row]=await sql`INSERT INTO community.web_support_tickets
      (run_id,partition_key,id,user_id,title,category,content,contact,status,mail_status,created_at,updated_at)
      VALUES(${run},'runtime',nextval('community.activity_seq'),${user},${payload.title},${payload.category},
      ${payload.content},${payload.contact},'open','pending',localtimestamp,localtimestamp) RETURNING id`;
    return numericId(row.id);
  });
}

export function postMessage(user:number,id:number,staff:boolean,content:string,close:boolean,request:unknown) {
  if (!staff && (close || !content)) throw missing();
  return command('community',user,request,'support.message',[id,staff,content,close],async(sql,run)=>{
    const [ticket]=await sql`SELECT status FROM community.web_support_tickets WHERE run_id=${run}
      AND id=${numericId(id)} AND (${staff} OR user_id=${user}) FOR UPDATE`;
    if(!ticket) throw missing();
    if(ticket.status!=='open'){
      if(close && !content) return id;
      throw createError({statusCode:400,statusMessage:'工单已关闭'});
    }
    if(content) await sql`INSERT INTO community.web_support_ticket_messages
      (run_id,partition_key,id,ticket_id,author_role,author_user_id,content,mail_status,created_at)
      VALUES(${run},'runtime',nextval('community.activity_seq'),${id},${staff?'staff':'user'},${user},${content},'pending',localtimestamp)`;
    await sql`UPDATE community.web_support_tickets SET updated_at=localtimestamp,
      status=${close?'closed':'open'} WHERE run_id=${run} AND id=${id}`;
    return id;
  });
}

function ticket(row:Record<string,any>):SupportTicketRow {
  return {...row,id:numericId(row.id),user_id:numericId(row.user_id)} as SupportTicketRow;
}

async function accounts(ids:number[]){
  return transaction('identity',async(sql,run)=>{
    const rows=await sql`SELECT id,username,email FROM identity.web_user_accounts WHERE run_id=${run} AND id IN ${sql(ids)}`;
    return new Map(rows.map(r=>[numericId(r.id),{username:r.username,email:r.email}]));
  });
}

export async function detail(id:number,user:number,staff:boolean,mark=true){
  const data=await transaction('community',async(sql,run)=>{
    const where=sql`WHERE run_id=${run} AND id=${numericId(id)} AND (${staff} OR user_id=${numericId(user)})`;
    const [row]=mark?await sql`UPDATE community.web_support_tickets SET
      ${sql(staff?'staff_last_read_at':'user_last_read_at')}=localtimestamp ${where} RETURNING *`
      :await sql`SELECT * FROM community.web_support_tickets ${where}`;
    if(!row) throw missing();
    const rows=await sql`SELECT * FROM community.web_support_ticket_messages WHERE run_id=${run}
      AND ticket_id=${id} ORDER BY created_at,id`;
    return {row:ticket(row),messages:rows.map(r=>({...r,id:numericId(r.id),ticket_id:id,
      author_user_id:numericId(r.author_user_id)} as SupportTicketMessageRow))};
  });
  const names=await accounts([data.row.user_id,...data.messages.map(m=>m.author_user_id)]);
  if(staff) Object.assign(data.row,names.get(data.row.user_id));
  for(const msg of data.messages) msg.username=names.get(msg.author_user_id)?.username;
  return data;
}

export async function review(status:'open'|'closed'){
  const rows=await transaction('community',async(sql,run)=>sql`SELECT * FROM community.web_support_tickets
    WHERE run_id=${run} AND status=${status} ORDER BY updated_at DESC,id DESC LIMIT ${status==='open'?50:20}`);
  if(!rows.length) return [];
  const names=await accounts(rows.map(r=>numericId(r.user_id)));
  return rows.map(r=>({...ticket(r),...names.get(numericId(r.user_id))}));
}
