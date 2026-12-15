import {randomBytes} from 'node:crypto';
import type {OidcProvider} from '../../services/oidc/config.ts';
import type {Transaction} from '../../services/oidc/transaction.ts';
import {linkOurTaiko} from '../../services/oidc/ourtaiko-link.ts';
import {transaction} from './connection.ts';
import {sessionCheck} from './oidc-login.ts';

export async function completeLink(provider:OidcProvider,user:number,subject:string,
    t:Transaction,assertConfig:()=>string) {
  if (provider.id!=='ourtaiko' || !provider.remoteLinkEnabled) return 'not_requested';
  for (let retry=0;retry<2;retry++) {
    const attempt=randomBytes(32).toString('hex');
    const request = await transaction('identity',async(sql,run)=>{
      await sessionCheck(sql,run,t,assertConfig());
      const issuer=Buffer.from(provider.issuer), sub=Buffer.from(subject);
      const [row]=await sql`SELECT remote_link_operation_id AS op,remote_link_status AS status,user_id::text AS external_id
        FROM identity.web_external_identities WHERE run_id=${run} AND user_id=${user}
        AND issuer=${issuer} AND subject=${sub} AND status='active' FOR UPDATE`;
      if (!row) return {status:'pending'};
      const [previous]=await sql`SELECT attempt_id,service_id,outcome,lease_until>localtimestamp AS leased,
        retry_at>localtimestamp AS cooling FROM identity.web_oidc_remote_link_attempts
        WHERE run_id=${run} AND operation_id=${row.op} ORDER BY created_at DESC,attempt_id DESC LIMIT 1 FOR UPDATE`;
      if (previous && previous.service_id!==provider.clientId) return {status:'failed'};
      if (row.status==='linked' || previous && ((previous.outcome==='pending' && previous.leased) || previous.cooling))
        return {status:String(row.status)};
      if (previous?.outcome==='pending') await sql`UPDATE identity.web_oidc_remote_link_attempts SET outcome='unknown',
        error_code='lease_expired',updated_at=localtimestamp WHERE run_id=${run} AND attempt_id=${previous.attempt_id}`;
      await sql`INSERT INTO identity.web_oidc_remote_link_attempts
        (run_id,partition_key,attempt_id,operation_id,issuer,subject,service_id,external_id,outcome,lease_until,created_at,updated_at)
        VALUES(${run},'runtime',${attempt},${row.op},${issuer},${sub},${provider.clientId},${row.external_id},
          'pending',localtimestamp+interval '2 minutes',localtimestamp,localtimestamp)`;
      await sql`UPDATE identity.web_external_identities SET remote_link_status='pending',updated_at=localtimestamp
        WHERE run_id=${run} AND remote_link_operation_id=${row.op}`;
      return {op:String(row.op),externalId:String(row.external_id)};
    });
    if ('status' in request) return request.status;
    // The remote pair stays stable on retries. No locks are held across the remote call.
    const result=await linkOurTaiko(provider,subject,request.externalId);
    const status=result.outcome==='unknown'?'pending':result.outcome;
    const saved=await transaction('identity',async(sql,run)=>{
      const [identity]=await sql`SELECT id FROM identity.web_external_identities
        WHERE run_id=${run} AND remote_link_operation_id=${request.op} AND user_id=${user} FOR UPDATE`;
      const [latest]=await sql`SELECT attempt_id FROM identity.web_oidc_remote_link_attempts
        WHERE run_id=${run} AND operation_id=${request.op} ORDER BY created_at DESC,attempt_id DESC LIMIT 1 FOR UPDATE`;
      if (!identity || latest?.attempt_id!==attempt) return false;
      await sql`UPDATE identity.web_oidc_remote_link_attempts SET outcome=${result.outcome},error_code=${result.code||null},
        remote_linked_at=${result.linkedAt||null},retry_at=localtimestamp+${result.retryAfter??null}::integer*interval '1 second',
        updated_at=localtimestamp WHERE run_id=${run} AND attempt_id=${attempt}`;
      await sql`UPDATE identity.web_external_identities SET remote_link_status=${status},updated_at=localtimestamp
        WHERE run_id=${run} AND id=${identity.id}`;
      return true;
    }).catch(()=>false);
    if (!saved) return 'pending';
    if (result.outcome!=='unknown' || retry===1) return status;
  }
  return 'pending';
}
