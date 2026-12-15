import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createDailyActivityMemo, recordDailyActivity } from '../server/services/user-activity/daily-activity.ts';
import { transform } from 'esbuild';
const source = await readFile(new URL('../server/utils/account/auth.ts', import.meta.url), 'utf8');
const body = source.slice(source.indexOf('export const getAccountUserFromEvent ='), source.indexOf('export const requireAccountUser ='));
const { code } = await transform(body.replace('export const ', 'globalThis.resolveUser = '), { loader: 'ts' });
function runtime(token, session, recordActivity = async () => false) {
  const memo = createDailyActivityMemo();
  const context = vm.createContext({
    recordDailyActivity: (db,id) => recordDailyActivity(db,id,new Date(),memo),
    readSessionTokenFromEvent: () => token,
    identity: { session },
    product: { recordActivity },
    deleteCookie: () => {},
    SESSION_COOKIE_NAME: 'stv_session'
  });
  vm.runInContext(code, context);
  return context.resolveUser;
}
test('anonymous requests never initialize the database (including prerender)', async()=> {
 let calls=0;const resolve=runtime(null,async()=>{calls++;throw Error('DB unavailable')});
 assert.equal(await resolve({}),null);assert.equal(calls,0);
});
test('authenticated requests keep database failures visible', async()=> {
 const resolve=runtime('session',async()=>{throw Error('DB unavailable')});
 await assert.rejects(resolve({}),/DB unavailable/);
});
test('valid sessions record activity and expired sessions stay anonymous', async () => {
  const activity = [];
  const row = { id: 42 };
  const track = async (id) => { activity.push(id); };
  const resolve = runtime('session', async token => token === 'session' ? row : null, track);
  assert.equal(await resolve({}), row);
  const expired = runtime('expired', async () => null, track);
  assert.equal(await expired({}), null);
  assert.deepEqual(activity, [42]);
});
test('activity failures do not invalidate the authenticated session', async () => {
  const row = { id: 42 };
  const resolve = runtime('session', async () => row, async () => { throw Error('unavailable'); });
  assert.equal(await resolve({}), row);
});
