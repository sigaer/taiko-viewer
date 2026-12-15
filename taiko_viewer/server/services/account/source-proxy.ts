import { principalProxy } from '../../infrastructure/da2/principal-proxy.ts';
import {getQuery,isError,type H3Event} from 'h3';
import {enforceTaikoOpenQuota} from '../../utils/taiko-open.ts';
import { readPrivateSource } from '../../infrastructure/da2/source-read.ts';
import {currentScoreScope} from '../../infrastructure/taiko-publication/scope.ts';
import {PublicationUnavailableError} from '../../infrastructure/taiko-publication/client.ts';
import {recordPrivateSourceView} from '../../infrastructure/account/private-source-response.ts';
import {isMergedSource} from '../../infrastructure/account/merged-source-id.ts';
import {readAuthorizedMergedSource} from './merged-source-read.ts';
import {principalFailure} from './principal-access.ts';
export async function sourceProxyRequest<T>(event:H3Event,apiName:string,task:()=>Promise<T>){
  try{await enforceTaikoOpenQuota(event,apiName);return await task();}
  catch(error){if(isError(error)||error instanceof PublicationUnavailableError)throw error;throw new PublicationUnavailableError();}
}
export async function updateAuthorizedSource(event:H3Event,sourceInput:unknown,platform:'wahlap'|'hiroba',
  options:{showAll?:boolean;includeImage?:boolean;email?:unknown;password?:unknown}={}){
  return principalProxy(event,'update',{source:sourceInput,platform,showAll:Boolean(options.showAll),
    includeImage:options.includeImage!==false,email:typeof options.email==='string'?options.email:'',password:typeof options.password==='string'?options.password:''});
}
export async function readAuthorizedSourceHistory(event:H3Event,sourceInput:unknown){
  const requested=getQuery(event).format;
  if(requested!==undefined&&requested!=='raw-v1')throw principalFailure(400,'历史格式无效。');
  const rawFormat=requested==='raw-v1';
  if(isMergedSource(sourceInput))return readAuthorizedMergedSource(event,sourceInput,'history',rawFormat);
  return readPrivateSource(event,sourceInput,'history_read',async()=>{
    const source=String(sourceInput).trim(),scope=currentScoreScope(source)!,names=(await scope.reader.listHistory(source)).filter(name=>name.startsWith('data_')&&name.endsWith('.json')).sort();
    if(rawFormat&&!scope.lease.view)throw new PublicationUnavailableError();
    const snapshots:Array<{capturedAt:string;payload:Record<string,unknown>;fileName?:string;fileMtime?:number;fileCtime?:number}>=[];let bytes=0;
    for(const name of names){
      const raw=await scope.reader.readHistory(source,name);bytes+=Buffer.byteLength(raw)+Buffer.byteLength(name)+128;
      if(bytes>32*1024*1024)throw new PublicationUnavailableError();
      let payload:Record<string,any>;
      try{payload=JSON.parse(raw);if(!payload||typeof payload!=='object')continue;
      }catch{continue;}
      const capturedAt=String(payload._meta?.ts||name).trim();
      let item:{capturedAt:string;payload:Record<string,unknown>;fileName?:string;fileMtime?:number;fileCtime?:number};
      if(rawFormat){if(Array.isArray(payload))continue;const times=await scope.lease.fileTimes('history/'+name);
        item={capturedAt,payload,fileName:name,fileMtime:times.mtime,fileCtime:times.ctime};}
      else item={capturedAt,payload};
      // Include repeated timestamps and metadata in the actual serialized
      // envelope budget, not only the source JSON bytes.
      const outputBytes=Buffer.byteLength(JSON.stringify(item))+1;
      bytes+=Math.max(0,outputBytes-Buffer.byteLength(raw)-Buffer.byteLength(name)-128);
      if(bytes>32*1024*1024-512)throw new PublicationUnavailableError();
      snapshots.push(item);
    }
    recordPrivateSourceView(event,scope.lease.view);
    return {ok:true,taikoId:source,snapshots,...(rawFormat?{historyFormat:'raw-v1'}:{})};
  });
}
