import {createError} from 'h3';
import {command} from './commands.ts';
import {transaction, numericId} from './connection.ts';
import type {SupportTicketRow, SupportTicketMessageRow} from '../../utils/support.ts';

type Input = Pick<SupportTicketRow, 'title'|'category'|'content'|'contact'>;
const missing = () => createError({statusCode:404,statusMessage:'工单不存在'});

// Public numbers and pre-migration links can only overlap for the same
// ticket (enforced by the ticket_no constraint). Keep all writes on the PK.
export async function resolveTicketId(input: unknown, user: number, staff: boolean) {
  const ref = Number(input);
  if (!Number.isSafeInteger(ref) || ref <= 0) {
    throw createError({statusCode: 400, statusMessage: '工单编号无效'});
  }
  return transaction('community', async (sql, run) => {
    const [row] = await sql`SELECT id FROM community.web_support_tickets
      WHERE run_id=${run} AND (ticket_no=${ref} OR id=${ref})
        AND (${staff} OR user_id=${numericId(user)})`;
    if (!row) throw missing();
    return numericId(row.id);
  });
}

// No transport is started by the database transaction. A pending ticket never implies delivery.
export async function createTicket(user:number, payload:Input, request:unknown) {
  let created = false;
  const id=await command('community',user,request,'support.create',payload,async(sql,run)=>{
    const [row]=await sql`INSERT INTO community.web_support_tickets
      (run_id,partition_key,id,user_id,title,category,content,contact,status,mail_status,created_at,updated_at)
      VALUES(${run},'runtime',nextval('community.activity_seq'),${user},${payload.title},${payload.category},
      ${payload.content},${payload.contact},'open','pending',localtimestamp,localtimestamp) RETURNING id`;
    created=true;
    return numericId(row.id);
  });
  return {id,created};
}

export async function postMessage(user:number,id:number,staff:boolean,content:string,close:boolean,request:unknown) {
  if (!staff && (close || !content)) throw missing();
  let created = false;
  const messageId=await command('community',user,request,'support.message',[id,staff,content,close],async(sql,run)=>{
    const [ticket]=await sql`SELECT status FROM community.web_support_tickets WHERE run_id=${run}
      AND id=${numericId(id)} AND (${staff} OR user_id=${user}) FOR UPDATE`;
    if(!ticket) throw missing();
    if(ticket.status!=='open'){
      if(close && !content) return id;
      throw createError({statusCode:400,statusMessage:'工单已关闭'});
    }
    const [message]=content ? await sql`INSERT INTO community.web_support_ticket_messages
      (run_id,partition_key,id,ticket_id,author_role,author_user_id,content,mail_status,created_at)
      VALUES(${run},'runtime',nextval('community.activity_seq'),${id},${staff?'staff':'user'},${user},${content},'pending',localtimestamp) RETURNING id` : [];
    await sql`UPDATE community.web_support_tickets SET updated_at=localtimestamp,
      status=${close?'closed':'open'} WHERE run_id=${run} AND id=${id}`;
    created=true;
    return message?numericId(message.id):id;
  });
  return {messageId,created};
}

export function recordDelivery(id:number,user:number,ticketId:number|null,sent:boolean) {
  return transaction('community',async(sql,run)=>{
    const status=sent?'sent':'failed',reason=sent?null:'邮件发送失败';
    const result=ticketId===null ? await sql`UPDATE community.web_support_tickets
        SET mail_status=${status},mail_error=${reason}
        WHERE run_id=${run} AND id=${id} AND user_id=${user} AND mail_status='pending'`
      : await sql`UPDATE community.web_support_ticket_messages SET mail_status=${status},mail_error=${reason}
        WHERE run_id=${run} AND id=${id} AND author_user_id=${user} AND ticket_id=${ticketId} AND mail_status='pending'`;
    if (result.count!==1) throw Error('Missing support delivery record');
  });
}

function ticket(row:Record<string,any>):SupportTicketRow {
  return {...row,id:numericId(row.id),ticket_no:numericId(row.ticket_no),user_id:numericId(row.user_id)} as SupportTicketRow;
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
    const dates=sql`*,created_at AT TIME ZONE 'Asia/Shanghai' AS created_at,updated_at AT TIME ZONE 'Asia/Shanghai' AS updated_at,
      user_last_read_at AT TIME ZONE 'Asia/Shanghai' AS user_last_read_at,staff_last_read_at AT TIME ZONE 'Asia/Shanghai' AS staff_last_read_at`;
    const [row]=mark?await sql`UPDATE community.web_support_tickets SET
      ${sql(staff?'staff_last_read_at':'user_last_read_at')}=localtimestamp ${where} RETURNING ${dates}`
      :await sql`SELECT ${dates} FROM community.web_support_tickets ${where}`;
    if(!row) throw missing();
    const rows=await sql`SELECT id,ticket_id,author_role,author_user_id,content,mail_status,mail_error,created_at AT TIME ZONE 'Asia/Shanghai' AS created_at FROM community.web_support_ticket_messages WHERE run_id=${run}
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
  const rows=await transaction('community',async(sql,run)=>sql`SELECT *,created_at AT TIME ZONE 'Asia/Shanghai' AS created_at,
    updated_at AT TIME ZONE 'Asia/Shanghai' AS updated_at FROM community.web_support_tickets
    WHERE run_id=${run} AND status=${status} ORDER BY community.web_support_tickets.updated_at DESC,id DESC LIMIT ${status==='open'?50:20}`);
  if(!rows.length) return [];
  const names=await accounts(rows.map(r=>numericId(r.user_id)));
  return rows.map(r=>({...ticket(r),...names.get(numericId(r.user_id))}));
}
