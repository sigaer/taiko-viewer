import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

// Only called after the fixture has checked the database, cluster and socket.
// Use the production application services and PG functions. The upstream public
// page is represented by a separate principal session, never by the form data.
export async function exerciseBindingRepository(t, web, bot) {
  const run = '00000000-0000-4000-8000-000000000001';
  const session = 'b'.repeat(64);
  const card = '000100200301';
  let publicName = '別人', checks = 0;
  globalThis.bindingTest = {
    transaction: (domain, task) => {
      assert.equal(domain, 'identity');
      return web.begin(tx => task(tx, run));
    },
    async verify(user, credential, id, proof) {
      checks++;
      assert.deepEqual([user, credential, id], [8, session, card]);
      const [preflight] = await bot`SELECT identity.observe_hiroba_binding(${user},${credential},${id},${proof},NULL,NULL) AS ok`;
      assert.equal(preflight.ok, true);
      const [observed] = await bot`SELECT identity.observe_hiroba_binding(${user},${credential},${id},${proof},${publicName},'太鼓') AS ok`;
      if (!observed.ok) throw Object.assign(Error("hiroba-name-mismatch"), { statusCode: 409 });
      return {title:'太鼓', titleplateId:0};
    }
  };
  t.after(() => { delete globalThis.bindingTest; });
  const result = await build({
    stdin: { contents: `export {startBindingVerification,confirmBindingVerification} from './server/utils/account/bindings.ts';
      export {profileSnapshot} from './server/infrastructure/da2/profile.ts';`,
      resolveDir: fileURLToPath(new URL('../../', import.meta.url)) },
    bundle:true, write:false, platform:'node', format:'esm',
    banner: { js: 'import {createRequire} from "node:module"; const require=createRequire('+JSON.stringify(import.meta.url)+');' },
    plugins:[{name:'isolated', setup(builder) {
      const stub = (filter, contents) => builder.onLoad({filter}, () => ({contents}));
      stub(/\/da2\/connection\.ts$/, 'export const transaction=globalThis.bindingTest.transaction,numericId=Number;');
      stub(/\/da2\/principal-proxy\.ts$/, 'export const verifyHirobaName=globalThis.bindingTest.verify;');
      stub(/\/account\/binding-lifecycle\.ts$/, 'export const removeViewerBinding=null,switchViewerBinding=null;');
      stub(/\/internal\/account\/shared\.ts$/, `
        export const readSessionTokenFromEvent = event => event.session, BIND_VERIFY_TTL_MS = 1800000,
          normalizeTaikoId = value => String(value || '').trim(), ensureNonEmpty = () => {},
          fetchBindPlayerProfile = () => {throw Error('wrong provider')}, sanitizeBinding = b => b, extractBindTitleInfo = t => t;
      `);
    }}]
  });
  const { startBindingVerification, confirmBindingVerification, profileSnapshot } =
    await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));
  const event = { session };
  const initial = await profileSnapshot(8);
  assert.equal(initial.qq, undefined);
  assert.deepEqual(initial.bindings, []);
  const challenge = await startBindingVerification(event, 8, '０００１ - ００２０ - ０３０１', 'hiroba');
  assert.equal(challenge.taikoId, card);
  assert.match(challenge.challengeName, /^[ぁ-ゖ]{5}$/);
  const { pending } = await profileSnapshot(8);
  assert.equal(pending.provider, 'hiroba');
  assert.equal(pending.taiko_id, card);
  assert.equal(pending.challenge_name, challenge.challengeName);
  const id = Number(pending.id);
  assert.equal(id, challenge.verificationId);
  const confirm = proof => confirmBindingVerification(event, 8, card, proof);
  await assert.rejects(confirm(id + 1), {statusCode:409});
  await assert.rejects(confirm(undefined), {statusCode:409});
  assert.equal(checks, 0);
  await assert.rejects(confirm(id), {statusCode:409});
  assert.equal((await profileSnapshot(8)).bindings.length, 0);
  publicName = challenge.challengeName;
  assert.deepEqual(await confirm(id), {ok:true});
  assert.deepEqual(await confirm(id), {ok:true});
  const done = await profileSnapshot(8);
  assert.equal(checks, 2);
  assert.equal(done.pending, undefined);
  assert.deepEqual(done.bindings.map(row => [row.source, row.taiko_id, row.is_current, row.verified_title]),
    [['hiroba',card,1,'太鼓']]);
  await assert.rejects(web`SELECT observed_session FROM identity.web_taiko_binding_verifications`, {code:'42501'});
}
