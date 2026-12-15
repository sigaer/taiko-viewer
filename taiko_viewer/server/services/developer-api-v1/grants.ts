import * as pg from '../../infrastructure/da2/grants.ts';
import { type Tx } from '../../infrastructure/da2/connection.ts';
import {product} from '../../infrastructure/da2/product.ts';
import {identity,lockSession} from '../../infrastructure/da2/identity.ts';
import {getCookie} from 'h3';

async function principal(event:H3Event,mutation=false){
 const owner=await sessionOwner(event,product,mutation);
 const check=async(sql:Tx)=>{
   const token=getCookie(event,'stv_session')!;
   await lockSession(sql,hash(token));
   if((await identity.browser(token))?.subject!==owner || !await identity.exists(Number(owner),true)) throw deny();
 };
 return {owner,check};
}
import {developerClientAdmitted} from './admission';
import {readBody,getRouterParam,getQuery,type H3Event} from 'h3';
import type {ResourceGrant} from '@sakura-taiko/contract';
import { sessionOwner } from './authority';
import {hash,ApiFailure,exactKeys,AUDIENCE,CONSENT_VERSION,LEGACY_CONSENT_VERSION,deny} from './common';
const bindingKey=(value:unknown)=>{if(typeof value!=='string'||!/^[1-9][0-9]{0,18}$/.test(value)||value==='0')throw new ApiFailure(400,'INVALID_REQUEST');return value;};
const dto=(row:Record<string,any>):ResourceGrant=>({grantId:row.grant_id,ownerUserId:row.owner_id,bindingId:row.binding_key,playerId:row.player_id,clientId:row.client_id,audience:row.audience,scopes:JSON.parse(row.scopes_json),consentVersion:row.consent_version,consentedAt:row.consent_time,issuedAt:row.issue_time,expiresAt:row.expiry,revokedAt:row.revocation,revision:row.revision});
function beforeCursor(event:H3Event,pattern:RegExp){
 const query=getQuery(event);exactKeys(query,['before']);
 if(query.before===undefined)return null;
 if(typeof query.before!=='string'||!pattern.test(query.before))throw new ApiFailure(400,'INVALID_CURSOR');
 return query.before;
}
export async function listGrants(event:H3Event){
 const {owner}=await principal(event);
 const {rows,...data}=await pg.list(owner,beforeCursor(event,/^[a-f0-9]{32}$/));
 if(owner!==await sessionOwner(event,product)) throw deny();
 return {...data,grants:rows.map(dto)};
}
export async function issueGrant(event:H3Event){
 const body=await readBody(event);if(!body||typeof body!=='object'||Array.isArray(body))throw new ApiFailure(400,'INVALID_REQUEST');
 exactKeys(body,['bindingId','clientId','scopes','expiresInDays','consent','consentVersion','audience']);
 const bindingId=bindingKey(body.bindingId),clientId=body.clientId;
 if(typeof clientId!=='string'||!/^clt_[a-f0-9]{32}$/.test(clientId)||body.consent!==true||body.audience!==AUDIENCE)throw new ApiFailure(400,'INVALID_REQUEST');
 const unified=body.consentVersion===CONSENT_VERSION;
 if(unified){
  // The server determines the complete read permission and its lifetime.
  if(body.scopes!==undefined||body.expiresInDays!==undefined)throw new ApiFailure(400,'INVALID_REQUEST');
 }else if(body.consentVersion!==LEGACY_CONSENT_VERSION
 ||!Array.isArray(body.scopes)||!body.scopes.length||body.scopes.length>2||body.scopes.some((s:unknown)=>s!=='profile:read'&&s!=='scores:read')||new Set(body.scopes).size!==body.scopes.length
 ||!Number.isInteger(body.expiresInDays)||body.expiresInDays<1||body.expiresInDays>90)throw new ApiFailure(400,'INVALID_REQUEST');
 if(!await developerClientAdmitted(clientId))throw deny();
 const {owner,check}=await principal(event,true);
 return {grant:dto(await pg.issue(owner,bindingId,clientId,unified?['account:read']:[...body.scopes].sort(),
   unified?null:body.expiresInDays,check))};
}
export async function revokeGrant(event:H3Event){
 const grantId=getRouterParam(event,'grantId')||'';if(!/^[a-f0-9]{32}$/.test(grantId))throw deny();
 const {owner,check}=await principal(event,true);return pg.revoke(owner,grantId,check);
}
export async function registerClient(event:H3Event){
 const body=await readBody(event);if(!body||typeof body!=='object'||Array.isArray(body))throw new ApiFailure(400,'INVALID_REQUEST');exactKeys(body,['displayName']);
 const name=body.displayName;if(typeof name!=='string'||!name.trim()||name.length>80)throw new ApiFailure(400,'INVALID_REQUEST');
 const {owner,check}=await principal(event,true);return pg.register(owner,name.trim(),check);
}
export async function listOwnClients(event:H3Event){
 const {owner}=await principal(event);
 const data=await pg.clients(owner,beforeCursor(event,/^clt_[a-f0-9]{32}$/));
 if(owner!==await sessionOwner(event,product)) throw deny();
 return data;
}
export async function disableClient(event:H3Event){const clientId=getRouterParam(event,'clientId')||'';
 const {owner,check}=await principal(event,true);return pg.disable(owner,clientId,check);}
