import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createApp,toNodeListener,defineEventHandler,createError} from 'h3';
import {build} from 'esbuild';
import sharp from 'sharp';

const exec=promisify(execFile);
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const options={dani:[{version:'2025',grades:['六段']},{version:'2026',grades:['六段','五級']}],constants:{pass:['10'],comprehensive:['10']},stars:[9],named:['SS'],pages:{pass:{10:1},comprehensive:{10:1},star:{9:1},named:{SS:1}}};
let serial=0;
async function fixture(task){
 const root=await mkdtemp('/var/tmp/progress-http-');const key=`__progress_test_${++serial}`;
 const state={root,binding:{id:7,source:'wahlap',taiko_id:'114514'},user:{id:1},readable:true,mode:'normal',children:[],logs:[],calls:[]};
 const original={error:console.error,createError:globalThis.createError,defineEventHandler:globalThis.defineEventHandler};
 globalThis[key]=state;globalThis.createError=createError;globalThis.defineEventHandler=defineEventHandler;
 console.error=(...args)=>state.logs.push(args);
 let server;
 try{
  state.compute=async(kind,args)=>{
   assert.equal(kind,'progress');
   state.calls.push(args);
   if(state.mode==='switch')state.binding.taiko_id='114516';
   if(state.mode==='no-socket')throw Object.assign(Error('Worker timeout'),{code:'ETIMEDOUT'});
   const commandOptions={cwd:root,encoding:'buffer',timeout:state.mode==='timeout'?100:15_000,
    killSignal:'SIGKILL',maxBuffer:30*1024*1024,
    env:{PATH:process.env.PATH,TAIKO_OFFLINE_ROOT:root,TAIKO_CENTER_ROOT:root,TAIKO_RUNTIME_ROOT:root,
     TAIKO_USERDATA_DIR:root+'/userdata',TAIKO_RUNTIME_ENV_FILE:root+'/absent.env',
     TAIKO_COMPUTE_ONLY:'1',OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'1'}};
   let command;
   if(state.realPython){
    const guard=`import sys,os\ndef guard(event,args):\n if event in ('socket.connect','socket.getaddrinfo','sqlite3.connect'):raise AssertionError('External IO forbidden')\n if event=='open' and isinstance(args[0],(str,bytes)) and os.fsdecode(args[0]).startswith(('/home/sigaer/taiko/','/home/sigaer/git/','/etc/taiko','/root/.ossutil')):raise AssertionError('Production data forbidden')\nsys.addaudithook(guard)\n`;
    const dispatch='from da2.ops.compute_worker import render\nsys.stdout.buffer.write(render(sys.argv[1:]))';
    command=exec(state.realPython,['-I','-c',guard+dispatch,...args],commandOptions);
   }else{
    const body=(state.mode==='bad-output'?Buffer.from('/private/fixture'):png).toString('base64');
    const port=state.mode==='render-failure'?"raise RuntimeError('synthetic-secret /private/fixture')":
     state.mode==='timeout'?'import time; time.sleep(10)':
     `import sys,base64; sys.stdout.buffer.write(base64.b64decode('${body}'))`;
    command=exec('/usr/bin/python3',['-I','-c',port],commandOptions);
   }
   state.children.push(command.child);
   return (await command).stdout;
  };
  state.options=options;
  state.toJpeg=buffer=>sharp(buffer).jpeg({quality:85}).toBuffer();
  const source=`const s=globalThis[${JSON.stringify(key)}];`;
  const dependencies={name:'progress-test',setup(builder){
   const stub=(filter,contents)=>builder.onLoad({filter},()=>({contents:source+contents}));
   stub(/\/da2\/compute-channel\.ts$/,'export const computeChannel=(...args)=>s.compute(...args)');
   // sharp is native: keep it out of the bundle and encode with the installed module.
   stub(/\/account\/image-encoding\.ts$/,'export const toJpeg=buffer=>s.toJpeg(buffer)');
   stub(/\/da2\/catalog\.ts$/,'export const catalogDataset=async()=>({rows:s.mode==="bad-options"?[]:[s.options]})');
   stub(/\/internal\/account\/shared\.ts$/,'export const getCurrentBindingRow=async()=>s.binding;export const userdataFileExists=async()=>s.readable;');
   stub(/\/taiko-domain\/publication\.ts$/,'export const withDomainScoreRead=async(_,fn)=>fn();');
   stub(/\/utils\/account(?:\/index)?\.ts$/,`export const requireAccountUser=async()=>{
    if(!s.user)throw globalThis.createError({statusCode:401,statusMessage:'Login required'});return s.user;
   };`);
  }};
  await build({entryPoints:['server/api/account/progress/image.get.ts'],bundle:true,platform:'node',
    format:'esm',alias:{'~':process.cwd()},plugins:[dependencies],outfile:root+'/route.mjs',
    banner:{js:"import {createRequire} from 'node:module'; const require=createRequire(import.meta.url);"}});
  const handler=(await import(root+'/route.mjs')).default;
  server=createServer(toNodeListener(createApp({onError:()=>{}}).use('/api/account/progress/image',handler)));
  server.listen(0,'127.0.0.1');await once(server,'listening');
  state.url=`http://127.0.0.1:${server.address().port}/api/account/progress/image`;
  state.request=query=>fetch(state.url+'?'+new URLSearchParams(query),{signal:AbortSignal.timeout(state.realPython?20000:5000)});
  await task(state);
 }finally{
  if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  for(const child of state.children){
   assert.ok(child.exitCode!==null||child.signalCode!==null,'worker must close before response settles');
   assert.throws(()=>process.kill(child.pid,0),{code:'ESRCH'});
  }
  console.error=original.error;globalThis.createError=original.createError;globalThis.defineEventHandler=original.defineEventHandler;delete globalThis[key];
  await rm(root,{recursive:true,force:true});
 }
}

test('all progress families return the rendered image as JPEG with private response headers',{timeout:15000},()=>fixture(async s=>{
 for(const query of [{kind:'dani',version:'2025',grade:'六段'},{kind:'constant',mode:'pass',constant:'10'},{kind:'constant',mode:'comprehensive',constant:'10'},{kind:'star',star:9},{kind:'named',name:'SS'}]){
  const response=await s.request(query);assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/image\/jpeg/);assert.match(response.headers.get('content-disposition'),/taiko-progress\.jpg/);assert.equal(response.headers.get('cache-control'),'no-store');
  const meta=await sharp(Buffer.from(await response.arrayBuffer())).metadata();
  assert.deepEqual([meta.format,meta.width,meta.height],['jpeg',1,1],'rendered image changed');
 }
 assert.equal(s.logs.length,0);
 assert.deepEqual(s.calls,[
  ['114514','dani','1','2025','六段'],['114514','constant','1','pass','10'],
  ['114514','constant','1','comprehensive','10'],['114514','star','1','9'],['114514','named','1','SS']
 ]);
}));
test('a profile change during rendering cannot deliver the previous account image',()=>fixture(async s=>{
 s.mode='switch';assert.equal((await s.request({kind:'star',star:9})).status,409);
}));
test('a compute socket timeout is retryable without disclosing worker details',()=>fixture(async s=>{
 s.mode='no-socket';assert.equal((await s.request({kind:'star',star:9})).status,503);
 assert.equal(s.logs[0][1].category,'worker_timeout');
}));
test('login, unbound source, missing data and invalid inputs retain distinct rejections',{timeout:15000},()=>fixture(async s=>{
 s.user=null;assert.equal((await s.request({kind:'star',star:9})).status,401);s.user={id:1};
 s.binding=null;assert.equal((await s.request({kind:'star',star:9})).status,400);s.binding={taiko_id:'114514'};
 s.readable=false;assert.equal((await s.request({kind:'star',star:9})).status,404);s.readable=true;
 for(const query of [{kind:'unknown'},{kind:'star',star:99},{kind:'dani',version:'2024',grade:'六段'},{kind:'constant',mode:'invalid',constant:'10'},...['1.5','NaN','Infinity','abc'].map(page=>({kind:'star',star:9,page}))])assert.equal((await s.request(query)).status,400);
 assert.equal(s.children.length,0,'business rejections must not launch renderers');
}));
test('renderer exception stays 500 with fixed diagnostics and no child details',{timeout:10000},()=>fixture(async s=>{
 s.mode='render-failure';const response=await s.request({kind:'star',star:9});assert.equal(response.status,500);
 const body=await response.text();assert.ok(!/synthetic-secret|\/private\/fixture|stderr|Traceback/.test(body));
 assert.ok(!/synthetic-secret|\/private\/fixture|Traceback/.test(JSON.stringify(s.logs)));
 assert.deepEqual(s.logs[0],['[progress-image]',{stage:'render-star',category:'worker_failure',exitCode:1}]);
}));
test('killed worker returns 503 only after process exit',{timeout:10000},()=>fixture(async s=>{
 s.mode='timeout';assert.equal((await s.request({kind:'star',star:9})).status,503);
 assert.equal(s.logs[0][1].category,'worker_killed');
}));
test('invalid image and invalid options output stay internal failures',{timeout:10000},async()=>{
 for(const mode of ['bad-output','bad-options'])await fixture(async s=>{
  s.mode=mode;const response=await s.request({kind:'star',star:9});assert.equal(response.status,500);
  assert.equal(s.logs[0][1].category,'invalid_output');assert.ok(!(await response.text()).includes('/private/fixture'));
 });
});
test('Python error categories never persist stderr, IDs or paths',async()=>{
 const {failProgressPython}=await import('../server/services/account/progress-errors.ts');
 const before=console.error,logs=[];console.error=(...args)=>logs.push(args);
 try{
  for(const [stderr,expected] of [["KeyError: 'fileName'",'history_contract'],['ModuleNotFoundError: secret','python_import'],['FileNotFoundError: /private/fixture','missing_input_or_asset'],['ValueError: synthetic-secret','python_value']]){
   assert.throws(()=>failProgressPython('render-dani',{code:1,stderr:Buffer.from(stderr)}),error=>error.statusCode===500&&!('stderr' in error)&&Object.keys(error.cause||{}).sort().join(',')==='message,statusCode,statusMessage');
   assert.equal(logs.at(-1)[1].category,expected);
  }
  assert.ok(!/synthetic-secret|\/private\/fixture/.test(JSON.stringify(logs)));
 }finally{console.error=before;}
});
test('HTTP route renders an installed wheel over synthetic canonical history, empty data and absent charts',
 {timeout:60000,skip:!process.env.TAIKO_PROGRESS_TEST_PYTHON||!process.env.TAIKO_PROGRESS_TEST_FIXTURE},()=>fixture(async s=>{
  await exec(process.env.TAIKO_PROGRESS_TEST_PYTHON,['-I',process.env.TAIKO_PROGRESS_TEST_FIXTURE,'--prepare-fixture',s.root],{timeout:10000,maxBuffer:1024*1024});
  s.realPython=process.env.TAIKO_PROGRESS_TEST_PYTHON;
  for(const [identity,version,grade] of [['114514','2025','六段'],['114516','2026','六段'],['114516','2026','五級']]){
   s.binding={taiko_id:identity};
   const response=await s.request({kind:'dani',version,grade});assert.equal(response.status,200,JSON.stringify({diagnostic:s.logs,syntheticFailure:s.syntheticFailure}));
   const bytes=Buffer.from(await response.arrayBuffer());assert.ok(bytes.length>1000);assert.ok(bytes.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff])));
  }
  assert.equal(s.logs.length,0);
 }));
