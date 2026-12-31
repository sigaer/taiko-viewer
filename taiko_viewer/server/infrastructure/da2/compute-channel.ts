import type { Presentation } from "../../internal/account/presentation.ts";
import {createConnection} from 'node:net';
import {acceptanceTarget} from './acceptance.ts';

// The service manager hands a single request to a dedicated read-only worker.
export function computeChannel(kind:'current'|'merged'|'developer'|'my-don-titles'|'recommendation-tool'|'recommendation'|'growth'|'progress'|'progress-options'|'portfolio'|'chart',args:string[],myDon?:Buffer,view?:Presentation){
  if (myDon && (kind !== 'chart' || args[1] !== 'my-don' || !/^\d{10,14}$/.test(args[0] || '') || myDon.length > 192*1024))
    throw Error('Invalid My Don attachment');
  const {database,pin,run}=acceptanceTarget();
  if(database!=='taiko_da2'||!pin||process.env.TAIKO_DA2_INTERNAL_RUN!==run) throw Error('Unavailable compute worker');
  const data=JSON.stringify({run,pin,kind,args,locale:view?.locale,region:view?.region,myDonBytes:myDon?.length})+'\n';
  if(Buffer.byteLength(data)>8192) throw Error('Invalid request');
  return new Promise<Buffer>((resolve,reject)=>{
    // A projection is an ordinary score read. Rendering and model evaluation
    // have a separate, deliberately small worker budget.
    const socket=createConnection(kind === 'current' ? '/run/taiko-da2-read.sock' : '/run/taiko-da2-compute.sock');
    const chunks:Buffer[]=[];
    let size=0;
    socket.setTimeout(120000,()=>socket.destroy(Object.assign(Error('Worker timeout'), {code:'ETIMEDOUT'})));
    socket.once('connect',()=>socket.end(myDon ? Buffer.concat([Buffer.from(data),myDon]) : data));
    socket.on('data',(chunk:Buffer)=>{
      size+=chunk.length;
      if(size>30*1024**2+4) return socket.destroy(Error('Response too large'));
      chunks.push(chunk);
    });
    socket.once('error',reject);
    socket.once('end',()=>{
      const bytes=Buffer.concat(chunks);
      if(bytes.length<5||bytes.readUInt32BE(0)!==size-4) return reject(Error('Incomplete computation'));
      resolve(bytes.subarray(4));
    });
  });
}
