import { principalProxy } from '../../infrastructure/da2/principal-proxy.ts';
import type {H3Event} from 'h3';
import { principalFailure, safePrincipalError } from './principal-access.ts';

/** Captured Source EX -> principal gate -> SQL caller/current/token proof.
 * Minting has no automatic replay: a lost response must not silently rotate a
 * token again. No durable receipt stores or regenerates the returned secret.
 */
export async function issueBotScoreToken(event:H3Event,body:Record<string,unknown>){
 try{
  if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.taikoId!=='string'||!/^[0-9]{1,25}$/.test(body.taikoId))throw principalFailure(400,'成绩 token 请求无效。');
  return principalProxy(event,'token',{principal:body.identityKey,sourceId:body.taikoId});
 }catch(error){throw safePrincipalError(error);}
}
