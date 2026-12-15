import {randomBytes} from 'node:crypto';
import {numericId, transaction, type Tx} from './connection.ts';
import {lockSession} from './identity.ts';
import {OidcFailure,type Transaction} from '../../services/oidc/transaction.ts';
import {createSessionToken, SESSION_TTL_MS, sha256, toIso} from '../../internal/account/shared.ts';
import type {OidcProvider} from '../../services/oidc/config.ts';
import type {AccountEmailProfile} from '../../services/oidc/account-profile.ts';

const bytes = (value:string) => Buffer.from(value,'utf8');
export async function start(t:Transaction) {
  return transaction('identity', async (sql, run) => {
    await sql`DELETE FROM identity.web_oidc_transactions WHERE run_id=${run} AND state_hash IN (
      SELECT state_hash FROM identity.web_oidc_transactions WHERE run_id=${run}
        AND expires_at<localtimestamp-interval '1 day' LIMIT 100)`;
    await sql`INSERT INTO identity.web_oidc_transactions
      (run_id,partition_key,state_hash,browser_hash,provider_id,config_hash,nonce,verifier,purpose,target_user_id,
        session_hash,return_path,locale,recovery_subject,recovery_external_id,expires_at,created_at)
      VALUES (${run},'runtime',${t.state_hash},${t.browser_hash},${t.provider_id},${t.config_hash},
        ${t.nonce},${t.verifier},${t.purpose},${t.target_user_id},${t.session_hash},${t.return_path},${t.locale},
        ${t.recovery_subject},${t.recovery_external_id},localtimestamp+interval '10 minutes',localtimestamp)`;
  });
}
export function match(state:string,browser:string,provider:string,config:string,recovery=false) {
  return transaction('identity',async(sql,run)=>{
    const where = sql`WHERE run_id=${run} AND state_hash=${state} AND browser_hash=${browser}
      AND provider_id=${provider} AND config_hash=${config} AND expires_at>localtimestamp`;
    const [t] = recovery ? await sql`SELECT * FROM identity.web_oidc_transactions ${where}
        AND consumed_at IS NOT NULL AND purpose='login' AND recovery_subject IS NOT NULL AND recovery_external_id IS NOT NULL`
      : await sql`UPDATE identity.web_oidc_transactions SET consumed_at=localtimestamp ${where} AND consumed_at IS NULL RETURNING *`;
    return t ? {...t,target_user_id:t.target_user_id===null?null:numericId(t.target_user_id)} as Transaction : null;
  });
}
export function recoveryHint(state:string,subject:string,external:string) {
  return transaction('identity',(sql,run)=>sql`UPDATE identity.web_oidc_transactions SET recovery_subject=${bytes(subject)},
    recovery_external_id=${external} WHERE run_id=${run} AND state_hash=${state} AND consumed_at IS NOT NULL`);
}
export function links(user:number) {
  return transaction('identity',(sql,run)=>sql`SELECT i.issuer,i.status,i.remote_link_status,
    a.error_code,a.outcome,(a.lease_until<=localtimestamp)::integer AS lease_expired,a.service_id
    FROM identity.web_external_identities i LEFT JOIN LATERAL (
      SELECT * FROM identity.web_oidc_remote_link_attempts
      WHERE run_id=i.run_id AND operation_id=i.remote_link_operation_id
      ORDER BY created_at DESC,attempt_id DESC LIMIT 1
    ) a ON true WHERE i.run_id=${run} AND i.user_id=${user}`);
}
export function existing(issuer:string,subject:string) {
  return transaction('identity',(sql,run)=>sql`SELECT user_id FROM identity.web_external_identities
    WHERE run_id=${run} AND issuer=${bytes(issuer)} AND subject=${bytes(subject)}`);
}
async function active(sql:Tx,run:string,hash:string,owner:number|null) {
  await lockSession(sql,hash);
  const [live] = await sql`SELECT FROM identity.live_session WHERE run_id=${run}
    AND session_hash=${hash} AND user_id=${owner}`;
  if (!live) throw new OidcFailure('session_changed');
}
export async function sessionCheck(sql:Tx,run:string,t:Transaction,session:string) {
  if ((session?sha256(session):null)!==t.session_hash) throw new OidcFailure('session_changed');
  if (t.session_hash) await active(sql,run,t.session_hash,t.target_user_id);
  else if (t.purpose==='link') throw new OidcFailure('session_changed');
}
export function check(t:Transaction,session:string,newSession?:string,user?:number) {
  return transaction('identity',async(sql,run)=>{
    await sessionCheck(sql,run,t,session);
    if (newSession) await active(sql,run,sha256(newSession),user!);
  });
}

async function createUser(sql:Tx,run:string,profile:AccountEmailProfile|null) {
  const email=profile?.email||'';
  if (!profile?.emailVerified || email.length>255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new OidcFailure('email_required');
  const [existing]=await sql`SELECT FROM identity.web_user_accounts WHERE run_id=${run}
    AND (lower(username)=lower(${email}) OR lower(email)=lower(${email}))`;
  if (existing) throw new OidcFailure('email_conflict');
  try {
    const username='viewer_'+randomBytes(16).toString('hex');
    const [row] = await sql`INSERT INTO identity.web_user_accounts
      (run_id,partition_key,id,username,email,password_hash,email_verified,created_at,updated_at)
      VALUES(${run},'runtime',nextval('identity.account_id_seq'),${username},${email},'oidc-only',1,localtimestamp,localtimestamp)
      RETURNING id`;
    return numericId(row.id);
  } catch (error:any) {
    if (error.code==='23505') throw new OidcFailure('email_conflict');
    throw error;
  }
}

export function finish(provider:OidcProvider,t:Transaction,session:string,sub:string,profile:AccountEmailProfile|null) {
  return transaction('identity',async(sql,run)=>{
    await sessionCheck(sql,run,t,session);
    if (t.recovery_subject && (t.purpose!=='link'|| t.recovery_subject.toString()!==sub))
      throw new OidcFailure('identity_conflict');
    const expected = t.recovery_external_id || profile?.externalId;
    if (expected) {
      if (t.purpose!=='link') throw new OidcFailure('existing_viewer_required');
      if (String(t.target_user_id)!==expected || (profile?.externalId && profile.externalId!==expected))
        throw new OidcFailure('identity_conflict');
    }
    const issuer=bytes(provider.issuer),subject=bytes(sub);
    const [row]=await sql`SELECT user_id,status FROM identity.web_external_identities
      WHERE run_id=${run} AND issuer=${issuer} AND subject=${subject} FOR UPDATE`;
    const userId=row ? numericId(row.user_id) : t.purpose==='link' ? t.target_user_id! : await createUser(sql,run,profile);
    if (row) {
      if (row.status!=='active' || (t.purpose==='link' && userId!==t.target_user_id)) throw new OidcFailure('identity_conflict');
    } else {
      await sql`INSERT INTO identity.web_external_identities (run_id,partition_key,id,user_id,provider_id,issuer,subject,status,
        remote_link_status,remote_link_operation_id,created_at,updated_at)
        VALUES(${run},'runtime',nextval('identity.external_id_seq'),${userId},${provider.id},${issuer},${subject},'active',
          'not_requested',${randomBytes(32).toString('hex')},localtimestamp,localtimestamp)`;
    }
    if (t.purpose!=='login') return { userId,newSession:undefined };
    const sessionToken=createSessionToken(),expiresAt=new Date(Date.now()+SESSION_TTL_MS);
    await sql`INSERT INTO identity.web_user_sessions (run_id,partition_key,session_token,user_id,expires_at,created_at,last_seen_at)
      VALUES(${run},'runtime',${sessionToken},${userId},${expiresAt}::timestamptz,localtimestamp,localtimestamp)`;
    return {userId, newSession:{sessionToken,expiresAt:toIso(expiresAt)}};
  }).catch((error:any)=>{
    if (['23505','40P01','55P03'].includes(error.code)) throw new OidcFailure('identity_conflict');
    throw error;
  });
}
