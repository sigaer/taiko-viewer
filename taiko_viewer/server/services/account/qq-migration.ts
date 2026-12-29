import { principalProxy } from '../../infrastructure/da2/principal-proxy.ts';
import type {H3Event} from 'h3';
import { principalFailure, safePrincipalError } from './principal-access.ts';

/** One shared Python transaction owns native + remote QQ migration. Code
 * issue is a single request; consumption retries the same code and target. */
export async function runQqMigration(event:H3Event,action:'issue'|'migrate',input:unknown){
 try{
  if(!input||typeof input!=='object'||Array.isArray(input))throw principalFailure(400,'QQ 迁移请求无效。');
  const body=input as Record<string,unknown>,principal=body.identityKey;
  if(typeof principal!=='string'||!/^(?:onebot_v11:[0-9]{1,128}|qq_official:[A-Za-z0-9_-]{1,128})$/.test(principal))throw principalFailure(400,'身份标识无效。');
  const { qq, code = '' } = body;
  if(action==='issue'&&!/^onebot_v11:[1-9][0-9]{4,14}$/.test(principal))throw principalFailure(403,'请使用原 QQ 私聊旧 bot 申请迁移验证码。');
  if(action==='migrate'&&(typeof qq!=='string'||!/^[1-9][0-9]{4,14}$/.test(qq)||typeof code!=='string'||(code!==''&&!/^[a-f0-9]{32}$/.test(code))
    ||(principal.startsWith('onebot_v11:') && principal!=='onebot_v11:'+qq && !code)))
    throw principalFailure(400,'请核对原 QQ 号。');
  return principalProxy(event,'qq',{action,principal,qq,code});
 }catch(error){throw safePrincipalError(error);}
}
