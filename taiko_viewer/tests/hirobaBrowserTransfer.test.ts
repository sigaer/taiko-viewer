import test from 'node:test';
import assert from 'node:assert/strict';
import { sendHirobaToViewer, receiveHirobaFromOpener, VIEWER_ORIGIN, HIROBA_ORIGIN } from '../utils/hirobaBrowserTransfer.ts';

const channel = '12345678-1234-1234-1234-123456789abc';
const payload = { format:'sakura-hiroba-scores',version:1,taikoNo:'123456789012',exportedAt:'2026-10-11T01:00:00.000Z',complete:true,
  scope:{genres:[1,2,3,4,5,6,7,8],levels:[4]},expectedCharts:0,songs:[] };
function windowFixture() {
  const listeners = new Set<any>(), timers = new Map<number,any>();
  const sent:any[] = [];
  const popup = {closed:false,postMessage:(...args:any[])=>sent.push(args)};
  const win:any = {opener:popup,location:{search:'?channel='+channel},crypto:{randomUUID:()=>channel},
    addEventListener:(_type:string,listener:any)=>listeners.add(listener),removeEventListener:(_type:string,listener:any)=>listeners.delete(listener),
    setInterval:(fn:any)=>{timers.set(timers.size+1,fn);return timers.size},clearInterval:(id:number)=>timers.delete(id),
    open:(url:string)=>{win.opened=url;return popup}};
  return {win,popup,sent,listeners,timers,dispatch:async(data:any,origin=HIROBA_ORIGIN,source:any=popup)=>{
    for(const listener of [...listeners]) await listener({data,origin,source});
  }};
}

test('receiver authenticates origin, opener and channel, validates payload and accepts exactly once',async()=>{
  const f=windowFixture();let imports=0;
  const dispose=receiveHirobaFromOpener(async()=>{imports++;return{ok:true}},f.win);
  const data={type:'sakura-hiroba-transfer:data',channel,payload};
  await f.dispatch(data,'https://evil.invalid');await f.dispatch(data,HIROBA_ORIGIN,{});
  await f.dispatch({...data,channel:'wrong'});await f.dispatch({...data,payload:{...payload,complete:false}});
  assert.equal(imports,0);
  await f.dispatch(data);await f.dispatch(data);
  assert.equal(imports,1);assert.equal(f.timers.size,0);
  assert.equal(f.sent[0][1],HIROBA_ORIGIN);assert.equal(f.sent[1][0].ok,true);
  dispose();assert.equal(f.listeners.size,0);
});

test('sender keeps scores out of URL and only hands them to the exact Viewer popup',async()=>{
  const f=windowFixture(),done:any[]=[];
  sendHirobaToViewer(payload,r=>done.push(r),f.win);
  assert.equal(f.win.opened,VIEWER_ORIGIN+'/account/hiroba-import?channel='+channel);
  assert.equal(f.win.opened.includes(payload.taikoNo),false);
  const ready={type:'sakura-hiroba-transfer:ready',channel};
  await f.dispatch(ready,'https://evil.invalid');await f.dispatch(ready,VIEWER_ORIGIN,{});
  assert.equal(f.sent.length,0);
  await f.dispatch(ready,VIEWER_ORIGIN);
  assert.equal(f.sent.length,1);assert.equal(f.sent[0][1],VIEWER_ORIGIN);assert.deepEqual(f.sent[0][0].payload,payload);
  const result={type:'sakura-hiroba-transfer:result',channel,taikoNo:payload.taikoNo,ok:true};
  await f.dispatch({...result,taikoNo:'999999999999'},VIEWER_ORIGIN);assert.equal(done.length,0);
  await f.dispatch(result,VIEWER_ORIGIN);await f.dispatch(result,VIEWER_ORIGIN);
  assert.equal(done.length,1);assert.equal(f.listeners.size,0);assert.equal(f.timers.size,0);
});

test('blocked/closed popup, cancellation and receiver disposal clean up their listeners',async()=>{
  const f=windowFixture();f.win.open=()=>null;
  assert.throws(()=>sendHirobaToViewer(payload,()=>{},f.win),/允许打开/);assert.equal(f.listeners.size,0);
  f.win.open=()=>f.popup;
  const done:any[]=[];const cancel=sendHirobaToViewer(payload,r=>done.push(r),f.win);
  f.popup.closed=true;for(const tick of [...f.timers.values()])tick();cancel();
  assert.equal(done.length,1);assert.equal(done[0].ok,false);assert.equal(f.timers.size,0);
  f.popup.closed=false;
  let resolve:any;
  const dispose=receiveHirobaFromOpener(()=>new Promise(r=>{resolve=r}),f.win);
  const pending=f.dispatch({type:'sakura-hiroba-transfer:data',channel,payload});
  dispose();resolve({ok:true});await pending;
  assert.equal(f.sent.filter(args=>args[0].type.endsWith(':result')).length,0);
  assert.equal(f.listeners.size,0);
  f.win.opener=null;assert.throws(()=>receiveHirobaFromOpener(async()=>({ok:true}),f.win),/发送并导入/);
});
