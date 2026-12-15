import { principalProxy } from '../../infrastructure/da2/principal-proxy.ts';
import {randomUUID} from 'node:crypto';
import type {H3Event} from 'h3';
import {MANUAL_SOURCE_ID} from '../../internal/account/source-lifecycle.ts';
import { type BotBindingIntent } from '../../infrastructure/account/bot-binding-rows.ts';
import { principalFailure, safePrincipalError } from './principal-access.ts';

const operationId=(input:unknown)=>{
 if(input===undefined||input===null||input==='')return randomUUID().replaceAll('-','');
 if(typeof input!=='string'||!(/^[a-f0-9]{32}$/.test(input)||/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(input)))throw principalFailure(400,'请求标识无效。');
 return input.replaceAll('-','');
};

/** SQL-only metadata. Never acquire a Source lock after starting SQL. */
export async function runBotBindingOperation(event:H3Event,action:BotBindingIntent['action'],body:Record<string,unknown>){
 try{
  if(!body||typeof body!=='object'||Array.isArray(body))throw principalFailure(400,'绑定请求无效。');
  const sourceId=(action==='upsert'||action==='remove')&&typeof body.taikoId==='string'?body.taikoId.trim():null;
  const platform=action==='upsert'?(body.source===undefined||body.source===''?'wahlap':body.source):null;
  if(action==='upsert'&&(!sourceId||!/^[0-9]{1,25}$/.test(sourceId)||MANUAL_SOURCE_ID.test(sourceId)||!['wahlap','hiroba'].includes(String(platform))))throw principalFailure(400,'绑定账号或来源无效。');
  if(action==='remove'&&(!sourceId||!/^[0-9]{1,25}$/.test(sourceId)))throw principalFailure(400,'删除目标无效。');
  const visible=(action==='upsert'||action==='visibility')?(body.visible===undefined?0:Number(body.visible)):null;
  if((action==='upsert'||action==='visibility')&&(![0,1].includes(visible!)||!['number','boolean','string','undefined'].includes(typeof body.visible)))throw principalFailure(400,'可见性无效。');
  if(action==='visibility'&&body.visible===undefined)throw principalFailure(400,'可见性无效。');
  const slot=action==='current'?Number(body.slot??0):null;
  if(action==='current'&&(!Number.isSafeInteger(slot)||slot!<0||slot!>=1000000))throw principalFailure(400,'槽位无效。');
  const forceLast=action==='remove'?(body.forceLast===undefined?false:body.forceLast):undefined;
  if(action==='remove'&&typeof forceLast!=='boolean')throw principalFailure(400,'删除确认无效。');
  const id=action==='read'?null:operationId(body.requestId);

  return principalProxy(event,'binding',{action,principal:body.identityKey,sourceId,platform,visible,slot,forceLast,id});
 }catch(error){throw safePrincipalError(error);}
}
