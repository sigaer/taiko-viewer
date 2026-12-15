import {proof} from '../../infrastructure/da2/grants.ts';
import {identity} from '../../infrastructure/da2/identity.ts';
import {product} from '../../infrastructure/da2/product.ts';
import {isIP} from 'node:net';
import {developerClientAdmitted} from './admission';
import {getCookie,getHeader,getRequestIP,getRequestURL,type H3Event} from 'h3';
import { ApiFailure, CONSENT_VERSION, OPEN_SCOPES, hash, deny } from './common';
export type ClientProof={clientId:string;tokenId:string;credentialHash:string};
export async function clientFromHash(db:typeof product,credentialHash:string):Promise<ClientProof>{
 const client=await db.developerClient(credentialHash);
 if(!client || !await developerClientAdmitted(client.clientId) || !await identity.exists(client.owner,true)) throw new ApiFailure(401,'UNAUTHENTICATED');
 return {clientId:client.clientId,tokenId:client.tokenId,credentialHash};
}
export async function apiClient(event:H3Event,db:typeof product){
 const value=getHeader(event,'authorization');const match=typeof value==='string'?/^Bearer ([A-Za-z0-9_-]{16,256})$/i.exec(value):null;
 const credential=match?.[1];if(!credential)throw new ApiFailure(401,'UNAUTHENTICATED');return clientFromHash(db,hash(credential));
}
/** Session-only authority never interprets a Developer Key as an owner. */
export async function sessionOwner(event:H3Event,db:typeof product,mutation=false,locked=false){
 if(getHeader(event,'authorization')!==undefined)throw new ApiFailure(401,'SESSION_REQUIRED');
 if(mutation){
  const origin=getHeader(event,'origin');const site=getHeader(event,'sec-fetch-site');
  if(!origin||origin!==getRequestURL(event).origin||(site&&site!=='same-origin'&&site!=='none'))throw new ApiFailure(403,'ORIGIN_REQUIRED');
 }
 const cookie=getCookie(event,'stv_session');if(!cookie||!/^[a-f0-9]{64}$/.test(cookie))throw new ApiFailure(401,'SESSION_REQUIRED');
 if(locked) throw new ApiFailure(503,'UNAVAILABLE');
 const owner=await identity.session(cookie);
 if (!owner?.email_verified) throw new ApiFailure(401,'SESSION_REQUIRED');
 return String(owner.id);
}
export async function publicApiDb(){return product;}
export async function quota(event:H3Event,db:typeof product,client?:ClientProof){
 const config=useRuntimeConfig();const specified=Number(client?config.developerApiClientDailyLimit:config.developerApiAnonymousDailyLimit);
 const limit=Number.isSafeInteger(specified)&&specified>0&&specified<=100000?specified:client?5000:300;
 // Trust X-Real-IP only from explicitly configured ingress sockets. Nginx
 // overwrites it with remote_addr; arbitrary X-Forwarded-For is never authority.
 const direct=getRequestIP(event)||'unknown';
 const trusted=String(config.developerApiTrustedProxyAddresses||'').split(',').map(x=>x.trim());
 const forwarded=getHeader(event,'x-real-ip');
 const ip=trusted.includes(direct)&&typeof forwarded==='string'&&isIP(forwarded)?forwarded:direct;
 const subject=client?'v1:client:'+client.clientId:'v1:ip:'+hash(ip).slice(0,56);
 if(!await db.consumeQuota(subject,limit)) throw new ApiFailure(429,'RATE_LIMITED');
 return;
}
export async function publicIdentity(event:H3Event,db:typeof product){
 const client=getHeader(event,'authorization')===undefined?undefined:await apiClient(event,db);await quota(event,db,client);
}
export type GrantProof={grantId:string;revision:string;ownerId:string;bindingId:string;playerId:string;taikoId:string;source:string;manualId:string|null;scopes:string[];expiresAt:string|null};
export async function proveGrant(db:typeof product,client:ClientProof,playerId:string,scope:string):Promise<GrantProof>{
 if(!/^plr_[a-f0-9]{32}$/.test(playerId)||!await developerClientAdmitted(client.clientId))throw deny();
 const [rows]=[[await proof(client,playerId)]];
 const row=rows[0];if(!row)throw deny();
 let scopes:unknown;try{scopes=JSON.parse(row.scopes_json);}catch{throw deny();}
 if(!Array.isArray(scopes)||scopes.length===0||scopes.some(s=>!OPEN_SCOPES.includes(s)))throw deny();
 if(row.consent_version===CONSENT_VERSION){
  if(scopes.length!==1||scopes[0]!=='account:read'||!OPEN_SCOPES.includes(scope as any))throw deny();
 }else if(scopes.includes('account:read')||!scopes.includes(scope))throw deny();
 const taikoId=String(row.taiko_id);if(!/^(?:[0-9]{1,25}|manual_[A-Za-z0-9_-]{1,18})$/.test(taikoId)){
  // Existing manual identifiers use the domain's own validated namespace.
  if(row.source!=='manual'||!/^[A-Za-z0-9_-]{1,25}$/.test(taikoId))throw deny();
 }
 return {grantId:row.grant_id,revision:row.revision,ownerId:row.owner_id,bindingId:row.binding_key,playerId,taikoId,source:row.source,manualId:row.manual_account_id,scopes:scopes as string[],expiresAt:row.expiry};
}
