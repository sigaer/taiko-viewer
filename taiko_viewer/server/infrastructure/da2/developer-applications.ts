import {createError} from 'h3';
import {transaction, numericId} from './connection.ts';
import type {DeveloperApplicationRow} from '../../internal/account/shared.ts';

export function applyDeveloper(user: number, request: {replyEmail:string; reason:string}, images:string[]) {
  return transaction('product', async (sql, run) => {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended('developer:'||${user}::text,0))`;
    const [latest] = await sql`SELECT status FROM product.web_developer_applications
      WHERE run_id=${run} AND user_id=${user} ORDER BY created_at DESC,id DESC LIMIT 1`;
    if (latest?.status==='pending' || latest?.status==='approved')
      throw createError({statusCode:409,statusMessage:latest.status==='pending'?'你已有待审批的开发者申请，请等待处理结果':'你的开发者权限已通过，无需重复申请'});
    const [created] = await sql`INSERT INTO product.web_developer_applications
      (run_id,id,user_id,reply_email,reason,image_urls_json,status,created_at,updated_at)
      VALUES(${run},nextval('product.developer_application_seq'),${user},${request.replyEmail},
        ${request.reason},${JSON.stringify(images)},'pending',localtimestamp,localtimestamp)
      RETURNING *,created_at AT TIME ZONE 'Asia/Shanghai' AS created_at,updated_at AT TIME ZONE 'Asia/Shanghai' AS updated_at`;
    return {...created,id:numericId(created.id),user_id:user} as DeveloperApplicationRow;
  });
}

export function decideDeveloper(application:DeveloperApplicationRow, reviewer:number, note:string,
    token: {hash:string;mask:string}|null) {
  return transaction('product', async(sql,run) => {
    const user = numericId(application.user_id);
    const [updated] = await sql`UPDATE product.web_developer_applications
      SET status=${token?'approved':'rejected'},review_note=${note||null},reviewed_by_user_id=${reviewer},
        reviewed_at=localtimestamp,updated_at=localtimestamp
      WHERE run_id=${run} AND id=${application.id} AND user_id=${user} AND status='pending'
      RETURNING status,review_note,reviewed_at AT TIME ZONE 'Asia/Shanghai' AS reviewed_at,
        updated_at AT TIME ZONE 'Asia/Shanghai' AS updated_at`;
    if (!updated) throw createError({statusCode:409,statusMessage:'该申请已处理，请刷新后重试'});
    if (token) {
      await sql`UPDATE product.web_developer_tokens SET status='revoked',revoked_at=localtimestamp,updated_at=localtimestamp
        WHERE run_id=${run} AND user_id=${user} AND status='active'`;
      await sql`INSERT INTO product.web_developer_tokens
        (run_id,partition_key,id,user_id,application_id,token_hash,token_mask,status,issued_by_user_id,issued_at,created_at,updated_at)
        VALUES(${run},'runtime',nextval('product.developer_token_seq'),${user},${application.id},${token.hash},
          ${token.mask},'active',${reviewer},localtimestamp,localtimestamp,localtimestamp)`;
    }
    return {...application,...updated,reviewed_by_user_id:reviewer};
  });
}
