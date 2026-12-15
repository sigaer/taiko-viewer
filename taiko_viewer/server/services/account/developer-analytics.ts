import { computeChannel } from '../../infrastructure/da2/compute-channel.ts';
import {createHash} from 'node:crypto';
import {createError,isError,type H3Event} from 'h3';
import {privateSourceResponse} from '../../infrastructure/account/private-source-response';
import {PublicationUnavailableError} from '../../infrastructure/taiko-publication/client';
import {isMergedSource} from '../../infrastructure/account/merged-source-id';
import {readAuthorizedSourceUserdata} from './source-access';
import {readAuthorizedMergedSource} from './merged-source-read';
import {enforceTaikoOpenQuota} from '../../utils/taiko-open';
import {acquireDeveloperAnalysisSlot} from './developer-analysis-limits';

type AnalysisKind='rating'|'recommendations';
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const readCurrent=(event:H3Event,id:string)=>isMergedSource(id)?readAuthorizedMergedSource(event,id,'current'):readAuthorizedSourceUserdata(event,id);

export async function getDeveloperAnalysisByUserid(event:H3Event,useridInput:unknown,kind:AnalysisKind){
 const release=acquireDeveloperAnalysisSlot();
 try{
  await enforceTaikoOpenQuota(event,'developer_userdata');
  const id=String(useridInput||'').trim();
  if(!id||id.length>128)throw createError({statusCode:400,statusMessage:'成绩账号标识无效'});
  return await privateSourceResponse(event,'current',async()=>{
   const merged=isMergedSource(id)
     ? await readAuthorizedMergedSource(event,id,'current',false,kind) : null;
   const before=merged?merged.current:await readCurrent(event,id);
   if(!before||typeof before!=='object'||!Array.isArray(before.songs))throw new PublicationUnavailableError();
   if(before.songs.length>20000)throw new PublicationUnavailableError();
   const revision=digest({songs:before.songs,meta:before._meta??null});
   const result = merged ? merged.analysis : JSON.parse((await computeChannel('developer', [id, kind])).toString('utf8'));
   const after=await readCurrent(event,id);
   if(!after||!Array.isArray(after.songs)||digest({songs:after.songs,meta:after._meta??null})!==revision)throw new PublicationUnavailableError();
   return {playerId:id,scoreRevision:revision,...result};
  });
 }catch(error){if(isError(error)||error instanceof PublicationUnavailableError)throw error;throw new PublicationUnavailableError();}
 finally{release();}
}
