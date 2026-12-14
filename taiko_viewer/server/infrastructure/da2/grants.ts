import {randomUUID} from 'node:crypto';
import {identity} from './identity.ts';
import {product} from './product.ts';
import {numericId,transaction,type Tx} from './connection.ts';
import {ApiFailure,AUDIENCE,CONSENT_VERSION,LEGACY_CONSENT_VERSION,deny} from '../../services/developer-api-v1/common.ts';
import type {ClientProof} from '../../services/developer-api-v1/authority.ts';

const key=()=>randomUUID().replaceAll('-','');
async function bindings(user:string, id?:string){
  return transaction('identity',async(sql,run)=>sql`SELECT b.id::text AS "bindingId",b.source,b.taiko_id AS "displayName",b.manual_account_id
    FROM identity.web_taiko_bindings b WHERE b.run_id=${run} AND b.user_id=${numericId(user)}
    ${id?sql`AND b.id=${numericId(id)}`:sql``}
    AND NOT EXISTS(SELECT FROM identity.web_taiko_binding_revocations v WHERE v.run_id=b.run_id AND v.binding_id=b.id)
    AND ((b.source IN ('wahlap','hiroba') AND b.verified_title IS NOT NULL AND b.manual_account_id IS NULL)
      OR (b.source='manual' AND b.manual_account_id=b.taiko_id AND EXISTS
        (SELECT FROM identity.taiko_manual_accounts m WHERE m.run_id=b.run_id AND m.taiko_id=b.taiko_id)))
    ORDER BY b.id LIMIT 101`);
}

function fields(sql:Tx){
  return sql`g.*,g.owner_user_id::text owner_id,g.binding_id::text binding_key,
    to_char(g.consented_at,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') consent_time,
    to_char(g.issued_at,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') issue_time,
    to_char(g.expires_at,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') expiry,
    to_char(g.revoked_at,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') revocation`;
}

async function approved(sql:Tx,run:string,id?:string){
  const rows=await sql`SELECT c.client_id AS "clientId",c.display_name AS "displayName",c.status,c.owner_user_id
    FROM product.web_developer_api_clients c JOIN product.web_developer_applications a
    ON a.run_id=c.run_id AND a.id=c.application_id AND a.user_id=c.owner_user_id
    WHERE c.run_id=${run} AND c.status='active' AND a.status='approved'
    ${id?sql`AND c.client_id=${id}`:sql``} ORDER BY c.client_id LIMIT 101 ${id?sql`FOR UPDATE OF c`:sql``}`;
  const clients=[];
  for(const row of rows){
    if(/^clt_[a-f0-9]{32}$/.test(row.clientId)&&await identity.exists(numericId(row.owner_user_id),true))
      clients.push({clientId:row.clientId,displayName:row.displayName,status:row.status});
  }
  return clients;
}

export async function list(owner:string,before:string|null){
  const available=await bindings(owner);
  return transaction('product',async(sql,run)=>{
    if(before && !(await sql`SELECT 1 FROM product.web_developer_resource_grants WHERE run_id=${run}
      AND owner_user_id=${owner} AND grant_id=${before}`).length)throw new ApiFailure(400,'INVALID_CURSOR');
    const rows=await sql`SELECT ${fields(sql)} FROM product.web_developer_resource_grants g WHERE g.run_id=${run}
      AND g.owner_user_id=${owner} ${before?sql`AND (g.issued_at,g.grant_id)<(SELECT issued_at,grant_id
       FROM product.web_developer_resource_grants WHERE run_id=${run} AND owner_user_id=${owner} AND grant_id=${before})`:sql``}
      ORDER BY g.issued_at DESC,g.grant_id DESC LIMIT 101`;
    const clients=await approved(sql,run);
    const resources=available.length?await sql`SELECT binding_id::text,player_id FROM product.web_developer_api_resources
      WHERE run_id=${run} AND binding_id IN ${sql(available.map(b=>numericId(b.bindingId)))}`:[];
    return {consentVersion:CONSENT_VERSION,audience:AUDIENCE,availableScopes:['account:read'],clients:clients.slice(0,100),
      bindings:available.slice(0,100).map(({bindingId,source,displayName})=>({bindingId,source,displayName,
        playerId:resources.find(r=>r.binding_id===bindingId)?.player_id??null})),
      rows:rows.slice(0,100),hasMore:{clients:clients.length>100,bindings:available.length>100,grants:rows.length>100},
      nextCursor:rows.length>100?rows[99]!.grant_id:null};
  });
}

async function log(sql:Tx,run:string,grant:string,action:string){
  await sql`INSERT INTO product.web_developer_resource_grant_events
   (run_id,partition_key,id,grant_id,owner_user_id,binding_id,client_id,action,scopes_json,consent_version,recorded_at)
   SELECT run_id,'runtime',nextval('product.consent_seq'),grant_id,owner_user_id,binding_id,client_id,${action},
   scopes_json,consent_version,now() AT TIME ZONE 'UTC' FROM product.web_developer_resource_grants
   WHERE run_id=${run} AND grant_id=${grant}`;
}

export function issue(owner:string,binding:string,client:string,scopes:string[],days:number|null,check:(sql:Tx)=>Promise<void>){
  return transaction('product',async(sql,run)=>{
    const [lock]=await sql`SELECT identity.lock_owned_binding(${run},${numericId(owner)},${numericId(binding)},false) ok`;
    if(!lock?.ok||!(await approved(sql,run,client)).length) throw deny();
    const [b]=await bindings(owner,binding);
    if(!b) throw deny();
    await sql`INSERT INTO product.web_developer_api_resources(run_id,partition_key,player_id,binding_id)
      VALUES(${run},'runtime',${'plr_'+key()},${binding}) ON CONFLICT(run_id,binding_id) DO NOTHING`;
    const [resource]=await sql`SELECT player_id FROM product.web_developer_api_resources WHERE run_id=${run} AND binding_id=${binding}`;
    const grant=key();
    await sql`INSERT INTO product.web_developer_resource_grants
      (run_id,partition_key,grant_id,revision,owner_user_id,binding_id,player_id,client_id,audience,taiko_id,source,
       manual_account_id,scopes_json,consent_version,consented_at,issued_at,expires_at)
      VALUES(${run},'runtime',${grant},${key()},${owner},${binding},${resource.player_id},${client},${AUDIENCE},
       ${b.displayName},${b.source},${b.manual_account_id},${JSON.stringify(scopes)},${days===null?CONSENT_VERSION:LEGACY_CONSENT_VERSION},
       now() AT TIME ZONE 'UTC',now() AT TIME ZONE 'UTC',(now() AT TIME ZONE 'UTC')+${days}::int*interval '1 day')
      ON CONFLICT(run_id,owner_user_id,binding_id,client_id) DO UPDATE SET grant_id=excluded.grant_id,
      revision=excluded.revision,player_id=excluded.player_id,audience=excluded.audience,taiko_id=excluded.taiko_id,
      source=excluded.source,manual_account_id=excluded.manual_account_id,scopes_json=excluded.scopes_json,
      consent_version=excluded.consent_version,consented_at=excluded.consented_at,issued_at=excluded.issued_at,
      expires_at=excluded.expires_at,revoked_at=NULL`;
    await log(sql,run,grant,'consent');
    await check(sql);
    const [row]=await sql`SELECT ${fields(sql)} FROM product.web_developer_resource_grants g WHERE run_id=${run} AND grant_id=${grant}`;
    return row;
  });
}

export function revoke(owner:string,grant:string,check:(sql:Tx)=>Promise<void>){
  return transaction('product',async(sql,run)=>{
    const [row]=await sql`SELECT revoked_at FROM product.web_developer_resource_grants
      WHERE run_id=${run} AND owner_user_id=${owner} AND grant_id=${grant} FOR UPDATE`;
    if(!row) throw deny();
    if(!row.revoked_at){
      await sql`UPDATE product.web_developer_resource_grants SET revoked_at=now() AT TIME ZONE 'UTC',revision=${key()}
        WHERE run_id=${run} AND grant_id=${grant}`;
      await log(sql,run,grant,'revoke');
    }
    await check(sql);
    return {ok:true};
  });
}

export async function proof(client:ClientProof,player:string){
  const auth=await product.developerClient(client.credentialHash);
  if(!auth||auth.clientId!==client.clientId||auth.tokenId!==client.tokenId||!await identity.exists(auth.owner,true)) throw deny();
  const [row]=await transaction('product',async(sql,run)=>sql`SELECT ${fields(sql)}
    FROM product.web_developer_resource_grants g JOIN product.web_developer_api_resources r USING(run_id,player_id,binding_id)
    WHERE g.run_id=${run} AND g.client_id=${client.clientId} AND g.player_id=${player} AND g.audience=${AUDIENCE}
    AND g.revoked_at IS NULL AND g.issued_at<=now() AT TIME ZONE 'UTC' AND g.consented_at<=g.issued_at
    AND ((g.consent_version=${CONSENT_VERSION} AND g.expires_at IS NULL)
     OR (g.consent_version=${LEGACY_CONSENT_VERSION} AND g.expires_at>now() AT TIME ZONE 'UTC'))`);
  if(!row||!await identity.exists(numericId(row.owner_id),true))throw deny();
  const [binding]=await bindings(row.owner_id,row.binding_key);
  if(!binding||binding.source!==row.source||binding.displayName!==row.taiko_id||binding.manual_account_id!==row.manual_account_id) throw deny();
  return row;
}

export function clients(owner:string,before:string|null){
  return transaction('product',async(sql,run)=>{
    const where=sql`run_id=${run} AND owner_user_id=${owner}`;
    if(before&&!(await sql`SELECT 1 FROM product.web_developer_api_clients WHERE ${where} AND client_id=${before}`).length)
      throw new ApiFailure(400,'INVALID_CURSOR');
    const rows=await sql`SELECT client_id AS "clientId", display_name AS "displayName",status
      FROM product.web_developer_api_clients WHERE ${where} ${before?sql`AND (created_at,client_id)<
      (SELECT created_at,client_id FROM product.web_developer_api_clients WHERE ${where} AND client_id=${before})`:sql``}
      ORDER BY created_at DESC,client_id DESC LIMIT 101`;
    return {clients:rows.slice(0,100),hasMore:rows.length>100,nextCursor:rows.length>100?rows[99]!.clientId:null};
  });
}

export function register(owner:string,name:string,check:(sql:Tx)=>Promise<void>){
  return transaction('product',async(sql,run)=>{
    const [app]=await sql`SELECT id FROM product.web_developer_applications WHERE run_id=${run}
      AND user_id=${owner} AND status='approved' ORDER BY id DESC LIMIT 1`;
    if(!app) throw deny();
    await sql`INSERT INTO product.web_developer_api_clients(run_id,client_id,application_id,owner_user_id,display_name,status,created_at)
      VALUES(${run},${'clt_'+key()},${app.id},${owner},${name},'active',now() AT TIME ZONE 'UTC')
      ON CONFLICT(run_id,application_id) DO NOTHING`;
    const [client]=await sql`SELECT client_id AS "clientId",display_name AS "displayName",status
      FROM product.web_developer_api_clients WHERE run_id=${run} AND application_id=${app.id} AND owner_user_id=${owner}`;
    if(!client) throw deny();
    await check(sql);
    return {client};
  });
}

export function disable(owner:string,client:string,check:(sql:Tx)=>Promise<void>){
  return transaction('product',async(sql,run)=>{
    const rows=await sql`UPDATE product.web_developer_api_clients SET status='disabled'
      WHERE run_id=${run} AND owner_user_id=${owner} AND client_id=${client}`;
    if(!rows.count) throw deny();
    await check(sql);
    return {ok:true};
  });
}
