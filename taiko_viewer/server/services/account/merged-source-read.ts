import {sourceProof} from '../../infrastructure/da2/source-read.ts';
import {readPrincipalBindings} from '../../infrastructure/da2/principal-proxy.ts';
import {computeChannel} from '../../infrastructure/da2/compute-channel.ts';
import {createHash} from 'node:crypto';
import {isError, type H3Event} from 'h3';
import { type BotBindingData } from '../../infrastructure/account/bot-binding-rows.ts';
import {mergedSourcePrincipal} from '../../infrastructure/account/merged-source-id.ts';
import {recordMergedSourceView} from '../../infrastructure/account/private-source-response.ts';
import { principalFailure, safePrincipalError } from './principal-access.ts';
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const unavailable=()=>safePrincipalError(new Error('Merged read unavailable'));
function composition(data:BotBindingData){
  const official=data.rows.filter(row=>row.source!=='manual');
  if(!data.virtual||official.length<2)throw principalFailure(409,'当前未使用 u0 合并账号。');
  // Preserve the previous client's profile index clamp after manual exclusion.
  const index=Math.max(0,data.rows.findIndex(row=>row.is_current===1));
  return {sources:official.map(row=>row.id),profileSource:official[Math.min(index,official.length-1)]!.id};
}
async function mergedFromPostgres(event:H3Event,principal:string,input:unknown,kind:'current'|'history',raw:boolean,analysis?:'rating'|'recommendations') {
  const capture = async () => {
    const bindings=await readPrincipalBindings(event,principal);
    const members=composition(bindings);
    const grants=[];
    for (const row of bindings.rows.filter(row=>row.source!=='manual')) {
      const current=await sourceProof(event,row.id,'source_read');
      if ('binding' in current && current.binding && current.binding.source!==row.source)
        throw principalFailure(403,'绑定来源已变更。');
      grants.push(current);
      if (kind==='history') grants.push(await sourceProof(event,row.id,'history_read'));
    }
    return {bindings, grants, ...members};
  };
  const original=await capture();
  const args=[analysis??kind,raw?'raw':'normal',original.profileSource,...original.sources];
  const {views,ruleRevision,derived}=JSON.parse((await computeChannel('merged',args)).toString('utf8'));
  if (!Array.isArray(views) || views.length!==original.sources.length ||
      views.some((v,i)=>v.identity!==original.sources[i]) || !derived || !ruleRevision) throw unavailable();
  if (hash(await capture())!==hash(original)) throw principalFailure(403,'合并账号绑定已变更。');
  recordMergedSourceView(event,hash({principal,bindings:original.bindings,views,profileSource:original.profileSource,ruleRevision}));
  return kind==='current'?derived:{ok:true,taikoId:String(input),...derived};
}
export async function readAuthorizedMergedSource(event:H3Event,input:unknown,kind:'current'|'history',rawHistory=false,analysis?:'rating'|'recommendations'){
  try{
    let principal:string;
    try{principal=mergedSourcePrincipal(input);}catch{throw principalFailure(400,'合并账号标识无效。');}
    return await mergedFromPostgres(event,principal,input,kind,rawHistory,analysis);
  }catch(error){
    // The PG actor and Bot boundary already return public HTTP errors.
    if (isError(error)) throw error;
    throw safePrincipalError(error);
  }
}
