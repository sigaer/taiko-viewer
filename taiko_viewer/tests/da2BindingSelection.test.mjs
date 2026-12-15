import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const bundled = await build({
  entryPoints: ['server/services/account/binding-lifecycle.ts'],
  platform: 'node', bundle: true, write: false, format: 'esm',
  plugins: [{name:'account-db', setup(builder) {
    builder.onResolve({filter:/^(h3|.*\/connection\.ts)$/}, () => ({path:'db',namespace:'fixture'}));
    builder.onLoad({filter:/.*/,namespace:'fixture'}, () => ({contents:`
      export const createError = o => Object.assign(Error(o.statusMessage),o);
      export const isError = e => 'statusCode' in e;
      export const numericId = Number;
      export const transaction = (domain,fn) => fn((sql,...values) => {
        globalThis.accountQueries.push([domain,sql.join('?'),values]);
        return globalThis.accountReplies.shift();
      },'run');
    `}));
  }}],
});
const {switchViewerBinding,removeViewerBinding} =
  await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].contents).toString('base64'));
test.beforeEach(() => {globalThis.accountQueries=[];globalThis.accountReplies=[];});
test.afterEach(() => {delete globalThis.accountQueries;delete globalThis.accountReplies;});

test('the selected binding is idempotent and ownership precedes changes',async()=>{
  accountReplies.push([], [{owned:true}], [{id:'12'}]);
  assert.deepEqual(await switchViewerBinding(8,12),{ok:true});
  assert.ok(accountQueries.every(([role,q])=>role==='identity'&&!/UPDATE|INSERT/.test(q)));
  assert.match(accountQueries[1][1],/lock_owned_binding/);
  assert.deepEqual(accountQueries[1][2],['run',8,12]);
  accountReplies.push([], [{owned:false}]);
  await assert.rejects(switchViewerBinding(8,13),{statusCode:404});
  assert.throws(()=>switchViewerBinding(8,true),{statusCode:400});
});

test('the previous current row is released before selecting the new row',async()=>{
  accountReplies.push([], [{owned:true}], [{id:'11'}], {count:1}, {count:1});
  assert.deepEqual(await switchViewerBinding(8,12),{ok:true});
  assert.match(accountQueries.at(-2)[1],/SET is_current=0/);
  assert.match(accountQueries.at(-1)[1],/SET is_current=1/);
});

test('only literal true confirms removing the final binding',async()=>{
  for (const force of [undefined,false,1,'true',true]) {
    accountReplies.push([{removed:'42',remaining:0}]);
    await removeViewerBinding(8,12,force);
    assert.deepEqual(accountQueries.at(-1)[2],[8,12,force===true]);
  }
});
