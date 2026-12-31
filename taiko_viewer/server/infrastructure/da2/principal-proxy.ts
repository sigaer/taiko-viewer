/** The native Bot service owns principal mutations and upstream credentials. */
import { createHash } from 'node:crypto';
import { createConnection } from 'node:net';
import { getHeader, createError, type H3Event } from 'h3';
import type { BotBindingData } from '../account/bot-binding-rows.ts';
import { validBotPrincipal } from '../account/principal-policy.ts';
import { RequestNotSent } from './account-channel.ts';
import { sourceActor } from './source-read.ts';
import { acceptanceTarget } from './acceptance.ts';

const unavailable = () => createError({statusCode:503,statusMessage:'账号服务暂时不可用，请稍后重试。'});

export async function principalProxy<T = any>(event:H3Event, operation:string, payload:object):Promise<T> {
  const actor = await sourceActor(event);
  const token = actor.tokenId && /^Bearer ([A-Za-z0-9_-]{16,256})$/i.exec((getHeader(event,'authorization')||'').trim())?.[1];
  // A digest is sufficient for the transaction's live actor check.
  const tokenHash = token ? createHash('sha256').update(token).digest('hex') : null;
  return sendPrincipal<T>({...actor, tokenHash}, operation, payload);
}

export function verifyHirobaName(userId: number, credential: string, taikoId: string, verificationId: number) {
  if (!credential) throw unavailable();
  const actor = { userId, session: createHash('sha256').update(credential).digest('hex'), tokenId: null };
  return sendPrincipal<{ title: string; titleplateId: number }>(actor, 'viewer_hiroba_verification', { taikoId, verificationId });
}

export function hirobaAccount(userId:number, credential:string, payload:object, replay:boolean) {
  if (!credential) throw unavailable();
  const actor = { userId, session:createHash('sha256').update(credential).digest('hex'), tokenId:null };
  return sendPrincipal(actor, replay ? 'account_hiroba_receipt' : 'account_hiroba', payload);
}

function sendPrincipal<T>(actor:object, operation:string, payload:object):Promise<T> {
  const { database, run, pin } = acceptanceTarget();
  if (database !== 'taiko_da2' || !pin || run !== process.env.TAIKO_DA2_INTERNAL_RUN) throw unavailable();
  const request = JSON.stringify({ run, pin, operation, payload, actor })+'\n';
  if (Buffer.byteLength(request)>32768) throw createError({ statusCode:400, statusMessage:'请求参数无效。' });
  return new Promise((resolve,reject)=>{
    const socket=createConnection('/run/taiko-bot-proxy/viewer.sock');
    let response='';
    socket.setEncoding('utf8');
    socket.setTimeout(600000,()=>socket.destroy(unavailable()));
    let connected=false;
    socket.on('connect',()=>{ connected=true; socket.write(request); });
    socket.on('data',part=>{
      response+=part;
      if(response.length>64*1024*1024) socket.destroy(unavailable());
    });
    socket.once('error',()=>reject(!connected && operation==='account_hiroba' ? new RequestNotSent() : unavailable()));
    socket.once('end',()=>{
      try{
        const result=JSON.parse(response);
        if(result.ok===true) resolve(result.value);
        else if([400,401,403,404,409,429,502,503].includes(result.status))
          reject(createError({statusCode:result.status,statusMessage:result.message}));
        else reject(unavailable());
      }catch{reject(unavailable());}
    });
  });
}

export async function readPrincipalBindings(event:H3Event, principal:string) {
  if(!validBotPrincipal(principal)) throw createError({statusCode:400,statusMessage:'身份标识无效。'});
  return principalProxy<BotBindingData>(event,'rows',{principal});
}
