import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

// Exercise the account service and PG repository together, replacing only I/O.
const fixture = `
  const state = () => globalThis.myDon;
  export const createError = options => Object.assign(Error(options.statusMessage), options);
  export const getCurrentBindingRow = async () => state().binding;
  export const userdataFileExists = async () => true;
  export const withPersonalScoreRead = async (_, fn) => fn(state().current);
  export const computeChannel = async (...args) => {
    state().calls.push(args);
    return state().responses.shift();
  };
  export const transaction = async (domain, fn) => {
    if (domain !== 'identity') throw Error('Wrong PG role');
    return fn((sql, ...args) => {
      state().queries.push([sql.join('?'),args]);
      return state().rows.shift();
    },'run');
  };
`;
const bundled = await build({
  entryPoints: ['server/utils/account/my-don.ts'],
  platform: 'node', bundle: true, write: false, format: 'esm',
  plugins: [{name:'my-don', setup(builder) {
    builder.onResolve({filter:/^(h3|.*\/(shared|personal|compute-channel\.ts|connection\.ts))$/},
      () => ({path:'io', namespace:'fixture'}));
    builder.onLoad({filter:/.*/,namespace:'fixture'}, () => ({contents:fixture}));
  }}],
});
const {getMyDonImageBuffer, getMyDonShowcaseSettings, updateMyDonShowcaseSettings} =
  await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].contents).toString('base64'));

const binding = {id:1,user_id:9,taiko_id:'hiroba_1',source:'hiroba',is_current:1,mydon_showcase_layout:'full_gold'};
const slots = ['B','A'].map(title_name => ({title_name,mydon_showcase_layout:'full_gold'}));
const options = Buffer.from(JSON.stringify(['A','B'].map(titleName => ({titleName,songIds:[123]}))));
test.beforeEach(() => {
  globalThis.myDon = {binding,current:binding,queries:[],rows:[],calls:[],responses:[]};
});
test.afterEach(() => { delete globalThis.myDon; });

test('image and selector keep the active binding, layout and saved slot order', async () => {
  const state = globalThis.myDon;
  const png = Buffer.from('89504e470d0a1a0a','hex');
  state.rows.push(slots,slots);
  state.responses.push(png,options);
  assert.equal(await getMyDonImageBuffer(9),png);
  const settings = await getMyDonShowcaseSettings(9);
  assert.deepEqual(settings.selectedTitles,['B','A']);
  assert.equal(settings.layoutMode,'full_gold');
  assert.deepEqual(state.calls,[['chart',['hiroba_1','my-don','full_gold','B','A']],['my-don-titles',['hiroba_1']]]);
});

test('layout-only saves preserve slots and stale updates abort before deletion', async () => {
  const state = globalThis.myDon;
  state.rows.push(slots,[{owned:true}],{count:1},[{owned:true}],{count:0});
  state.responses.push(options,options);
  await updateMyDonShowcaseSettings(9,undefined,'nickname');
  await assert.rejects(updateMyDonShowcaseSettings(9,['B'],'full'),{statusCode:409});
  assert.equal(state.queries.length,5);
  assert.ok(state.queries.every(([sql]) => !sql.includes('DELETE')));
});

test('missing worker data and binding changes cannot produce a successful empty profile', async () => {
  const state = globalThis.myDon;
  state.rows.push(slots,slots,slots);
  state.responses.push(Buffer.alloc(0),Buffer.from('{}'));
  await assert.rejects(getMyDonImageBuffer(9),{statusCode:502});
  await assert.rejects(getMyDonShowcaseSettings(9),{statusCode:502});
  state.current = {...binding,id:2};
  await assert.rejects(getMyDonShowcaseSettings(9),{statusCode:409});
  assert.equal(state.calls.length,2);
});

test('a late image request cannot render the newly selected binding under the old URL', async () => {
  await assert.rejects(getMyDonImageBuffer(9, '2'), {statusCode:409});
  assert.deepEqual(globalThis.myDon.queries, []);
  assert.deepEqual(globalThis.myDon.calls, []);
});
