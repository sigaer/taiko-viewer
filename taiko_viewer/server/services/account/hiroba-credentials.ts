import { principalProxy } from '../../infrastructure/da2/principal-proxy.ts';
import {randomUUID} from 'node:crypto';
import type {H3Event} from 'h3';
import { validHirobaSource } from './hiroba-authority.ts';
import {principalFailure,safePrincipalError} from './principal-access.ts';
import {PublicationUnavailableError} from '../../infrastructure/taiko-publication/client.ts';
const idFor=(value:unknown)=>{if(value===undefined||value===null||value==='')return randomUUID().replaceAll('-','');
 if(typeof value!=='string'||!(/^[a-f0-9]{32}$/.test(value)||/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)))throw principalFailure(400,'请求标识无效。');return value.replaceAll('-','');};
const unavailable=()=>principalFailure(503,'Hiroba 凭据服务暂不可用，请稍后重试。');
const safe=(error:unknown)=>{const result=safePrincipalError(error);return result instanceof PublicationUnavailableError?unavailable():result;};
export async function readHirobaCredentialStatus(event:H3Event,input:unknown){
 try{
  const target=typeof input==='string'?input.trim():'';if(!validHirobaSource(target))throw principalFailure(400,'账号标识无效。');
  return principalProxy(event,'hiroba_status',{target});
 }catch(error){throw safe(error);}
}
/** SQL-only credentials + optional QQ metadata, one COMMIT. Native discovery
 * holds no SQL transaction, writes no files and receives secrets only via stdin. */
export async function bindHirobaCredentials(event:H3Event,input:unknown){
 try{
  if(!input||typeof input!=='object'||Array.isArray(input))throw principalFailure(400,'Hiroba 请求无效。');const body=input as Record<string,unknown>;
  const text=(key:string)=>{const value=body[key];if(value===undefined)return '';if(typeof value!=='string')throw principalFailure(400,'Hiroba 请求无效。');return value.trim();};
  const email=text('email'),password=text('password'),target=text('targetTaikoNo'),principal=text('configuredByQq'),operationId=idFor(body.requestId);
  if(!email||!password||Buffer.byteLength(email)>255||Buffer.byteLength(password)>4096||(target&&!validHirobaSource(target)))throw principalFailure(400,'Hiroba 邮箱、密码或账号标识无效。');
  return principalProxy(event,'hiroba_bind',{principal,target,email,password,id:operationId});
 }catch(error){throw safe(error);}
}
