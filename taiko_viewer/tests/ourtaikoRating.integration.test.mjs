import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { createApp, defineEventHandler, toNodeListener } from 'h3';
import postgres from 'postgres';
import { closePostgres, requireTarget } from '../server/infrastructure/da2/connection.ts';
import { partnerRating } from '../server/services/ourtaiko-rating/http.ts';
import { accountRatingConsent } from '../server/services/ourtaiko-rating/consent.ts';
import { calculateRandomRating } from '../server/services/account/randomV2Calculation.ts';

const hash = text => createHash('sha256').update(text).digest('hex');
const hex = size => randomBytes(size).toString('hex');
const run = process.env.TAIKO_DA2_RUN_ID;
const host = process.env.DA2_TEST_SOCKET;
const database = process.env.DA2_TEST_DB;
const issuer = 'https://sso.ourtaiko.org';
const id = hex(16), token = hex(32);
const service = 'ot_' + hex(16), key = randomBytes(32).toString('base64url');
const sync = '10000001', manual = '980000000000000001';
const record = {song_no:1,level:4,high_score:960000,good_cnt:95,ok_cnt:4,ng_cnt:1,option_flg:[1,0,0,'01']};
const stamp = '2026-12-30T12:00:00.000Z';
const fixture = (identity, payload, opts = {}) =>
  writeFileSync(host + '/' + identity + '.fixture', JSON.stringify({payload, mtime:Date.parse(stamp)/1000,...opts}));

async function setup(sql) {
  const [db] = await sql`SELECT current_database() AS db,current_setting('data_directory') AS dir,
    current_setting('listen_addresses') AS listeners,session_user AS login`;
  assert.deepEqual({...db},{db:'da2_ourtaiko_test',dir:host+'/db',listeners:'',login:'da2_admin'});
  for (const path of ['./fixtures/ourtaikoRating.sql','../../scripts/da2-ourtaiko-rating.sql'])
    await sql.unsafe(readFileSync(new URL(path,import.meta.url),'utf8')).simple();
  // The rehearsal transport pins session_user to da2_admin instead of taiko_viewer.
  for (const table of ['consent','request','service'])
    await sql.unsafe(`CREATE POLICY isolated ON identity.ourtaiko_rating_${table} TO da2_identity_app
      USING (session_user='da2_admin' AND run_id=da2_endpoint.authorized_run())`);
  await sql`INSERT INTO identity.migration_run VALUES (${run},'runtime')`;
  await sql`INSERT INTO identity.partition VALUES (${run},'runtime','verified')`;
  await sql`INSERT INTO catalog.migration_run VALUES (${run},'runtime')`;
  await sql`INSERT INTO catalog.partition VALUES (${run},'runtime','verified')`;
  await sql`INSERT INTO identity.ourtaiko_rating_service VALUES (${run},${service},${Buffer.from(hash(key),'hex')},true,true)`;
  await sql`INSERT INTO identity.web_user_accounts VALUES (${run},42)`;
  await sql`INSERT INTO identity.live_session VALUES (${run},42,${hash(token)})`;
  await sql`INSERT INTO identity.web_external_identities VALUES
    (${run},1,42,'ourtaiko',${Buffer.from(issuer)},${Buffer.from(id)},'active','linked','pair')`;
  await sql`INSERT INTO identity.web_oidc_remote_link_attempts VALUES (${run},'pair',now(),'test','Sakura')`;
  await sql`INSERT INTO catalog.release VALUES (${run},'fixture',now())`;
  await sql.unsafe(`INSERT INTO da2_slim.song_data_item VALUES (0,'{"id":1,"legacy_ids":[101],"shelf_status":0}');
    INSERT INTO da2_slim.song VALUES (1,'Fixture','{"shelf_status":0}');
    INSERT INTO da2_slim.chart VALUES (1,1,4,100,'single',9);
    INSERT INTO da2_catalog.chart_constant VALUES (1,7,9,11,8,10,12,7,6)`).simple();
  const bridge = fileURLToPath(new URL('./fixtures/ourtaikoRatingBridge.mjs',import.meta.url));
  process.env.TAIKO_PYTHON_EXECUTABLE = host + '/bridge';
  writeFileSync(host + '/bridge', `#!${process.execPath}\n` + readFileSync(bridge,'utf8'), {mode:0o700});
  fixture(sync, {songs:[record,{...record,song_no:101,good_cnt:85}]});
  fixture(manual, {songs:[{...record,good_cnt:79}]});
}

test('OurTaiko partner and account APIs with isolated PostgreSQL and synthetic score publications',
  {skip:database !== 'da2_ourtaiko_test'}, async t => {
    assert.equal(process.env.TAIKO_ALLOW_TEST_DB_MUTATION,'1');
    assert.equal(process.env.TAIKO_DA2_MODE,undefined);
    requireTarget();
    const sql = postgres({host,port:Number(process.env.DA2_TEST_PORT),database,username:'da2_admin',max:1});
    const app = createApp();
    app.use('/api/partner/ourtaiko/rating', defineEventHandler(partnerRating));
    app.use('/api/account/ourtaiko/rating-consent', defineEventHandler(accountRatingConsent));
    const server = createServer(toNodeListener(app));
    t.after(async () => {
      server.closeAllConnections();
      server.close();
      await closePostgres();
      await sql.end();
    });
    await setup(sql);
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    const origin = base.replace('http:', 'https:');
    globalThis.useRuntimeConfig = () => ({ oidcEnabled:true, oidcProvidersJson:[{
      enabled:true,id:'ourtaiko',issuer,clientId:'Sakura',clientSecret:hex(32),
      remoteLinkEnabled:true,redirectUri:origin+'/api/account/oidc/ourtaiko/callback'
    }] });
    if (process.env.TAIKO_TEST_NITRO === '1') {
      // Exercise the real built route table, headers and runtime config using the same fixtures.
      const port=server.address().port;
      await new Promise(resolve => server.close(resolve));
      const child=spawn(process.execPath,[fileURLToPath(new URL('../.output/server/index.mjs',import.meta.url))],{
        stdio:['ignore','ignore','inherit'],
        env:{PATH:process.env.PATH,NODE_ENV:'test',NITRO_HOST:'127.0.0.1',NITRO_PORT:String(port),
          NUXT_OIDC_ENABLED:'true',NUXT_OIDC_PROVIDERS_JSON:JSON.stringify(globalThis.useRuntimeConfig().oidcProvidersJson),
          DA2_TEST_DB:database,DA2_TEST_PORT:process.env.DA2_TEST_PORT,DA2_TEST_SOCKET:host,
          TAIKO_DA2_RUN_ID:run,TAIKO_ALLOW_TEST_DB_MUTATION:process.env.TAIKO_ALLOW_TEST_DB_MUTATION,
          TAIKO_PYTHON_EXECUTABLE:process.env.TAIKO_PYTHON_EXECUTABLE},
      });
      const done=once(child,'exit');
      t.after(async()=>{child.kill('SIGTERM');await done;});
      for (let attempt=0;attempt<100;attempt++) {
        if (await fetch(base+'/api/account/auth/me').then(r=>r.ok,()=>false)) break;
        assert.equal(child.exitCode,null);
        await wait(100);
      }
    }
    const common = {'content-type':'application/json', 'x-forwarded-proto':'https'};
    async function query(status,code,body=JSON.stringify({id}),headers={},method='POST') {
      const res = await fetch(base+'/api/partner/ourtaiko/rating', {method,redirect:'manual',
        headers:{...common,'x-service-id':service,'x-service-key':key,...headers},body:method==='GET'?undefined:body});
      const result = await res.json();
      assert.equal(res.headers.get('cache-control'),'no-store');
      assert.equal(result.code,code);
      assert.equal(res.status,status);
      assert.deepEqual(Object.keys(result).sort(),['code','data','message']);
      assert.equal(result.message,'');
      if (status !== 200) assert.equal(result.data,null);
      if (status===429 || status===503) assert.ok(Number(res.headers.get('retry-after'))>0);
      return result.data;
    }
    async function consent(body, status=200, headers={}) {
      const res=await fetch(base+'/api/account/ourtaiko/rating-consent',{method:body?'POST':'GET',
        headers:{...common,cookie:'stv_session='+token,origin,...headers},body:body?JSON.stringify(body):undefined});
      assert.equal(res.status,status);
      assert.equal(res.headers.get('cache-control'),'no-store');
      return res.json();
    }
    const clearQuota = () => sql`DELETE FROM identity.ourtaiko_rating_request`;
    const change = async enabled => consent({revision:(await consent()).revision, enabled});
    await t.test('the Viewer login can read its own run but cannot issue or change credentials', async () => {
      const viewer = postgres({host,port:Number(process.env.DA2_TEST_PORT),database,username:'taiko_viewer',max:1});
      const scoped = (runId,task) => viewer.begin(async tx => {
        await tx`SET LOCAL ROLE da2_identity_app`;
        await tx`SELECT set_config('taiko.run_id',${runId},true)`;
        return task(tx);
      });
      try {
        const count = async tx => (await tx`SELECT count(*)::int AS n FROM identity.ourtaiko_rating_service`)[0].n;
        assert.equal(await scoped(run,count),1);
        assert.equal(await scoped(randomUUID(),count),0);
        await assert.rejects(scoped(run, tx => tx`UPDATE identity.ourtaiko_rating_service SET enabled=false`), {code:'42501'});
        await assert.rejects(scoped(randomUUID(), tx => tx`INSERT INTO identity.ourtaiko_rating_request
          VALUES (${run},${service},${hash(id)},now())`), {code:'42501'});
        await scoped(run,async tx=>{
          await tx`INSERT INTO identity.ourtaiko_rating_request VALUES (${run},${service},${hash(id)},now())`;
          await tx`DELETE FROM identity.ourtaiko_rating_request`;
        });
      } finally { await viewer.end(); }
    });
    await t.test('transport, header precedence, disabled / forbidden credentials and exact JSON', async () => {
      await query(403,'ORIGIN_INVALID','{',{origin:'','x-service-key':'bad'});
      await query(403,'ORIGIN_INVALID','{',{origin});
      await query(401,'SERVICE_UNAUTHORIZED','{',{'x-service-key':'bad'});
      await query(401,'SERVICE_UNAUTHORIZED',undefined,{'x-service-key':'a'.repeat(43)});
      await query(400,'REQUEST_INVALID',undefined,{},'GET');
      await query(400,'REQUEST_INVALID',undefined,{'x-forwarded-proto':'http'});
      await sql`UPDATE identity.ourtaiko_rating_service SET enabled=false`;
      await query(401,'SERVICE_UNAUTHORIZED');
      await sql`UPDATE identity.ourtaiko_rating_service SET enabled=true,can_read_rating=false`;
      await query(403,'SERVICE_FORBIDDEN','{');
      await sql`UPDATE identity.ourtaiko_rating_service SET can_read_rating=true`;
      for (const body of ['', '{','[]','{}', 'x'.repeat(1100), '{"id":12}', JSON.stringify({id:'A'.repeat(32)}),
        JSON.stringify({id:id+'\n'}),JSON.stringify({id,extra:true}),`{"id":"${id}","id":"${id}"}`])
        await query(400,'REQUEST_INVALID',body);
      await query(400,'REQUEST_INVALID',undefined,{'content-type':'text/plain'});
      assert.equal((await sql`SELECT FROM identity.ourtaiko_rating_request`).length,0);
    });
    await t.test('only confirmed pairs, consent before binding, same-origin browser grant and stale-tab protection',async()=>{
      await query(404,'NOT_FOUND',JSON.stringify({id:hex(16)}));
      for(const state of ['pending','failed','not_requested']){
        await sql`UPDATE identity.web_external_identities SET remote_link_status=${state}`;
        await query(404,'NOT_FOUND');
        await consent({enabled:true,revision:(await consent()).revision},409);
      }
      await sql`UPDATE identity.web_external_identities SET status='inactive',remote_link_status='linked'`;
      await query(404,'NOT_FOUND');
      await sql`UPDATE identity.web_external_identities SET status='active'`;
      await sql`UPDATE identity.web_oidc_remote_link_attempts SET service_id='previous'`;
      await query(404,'NOT_FOUND');
      await sql`DELETE FROM identity.web_oidc_remote_link_attempts`;
      // A reverse link has no outgoing attempt. The confirmed local pair still counts.
      await query(403,'CONSENT_REQUIRED');
      await clearQuota();
      await consent(null,401,{cookie:''});
      await consent(null,401,{authorization:'Bearer synthetic'});
      const {revision}=await consent();
      const request = {enabled:true,revision};
      await consent(request,403,{origin:'https://evil.invalid'});
      await consent(request,403,{'sec-fetch-site':'cross-site'});
      await consent({...request,id},400);
      assert.equal((await consent(request)).enabled,true);
      await consent(request,409);
      await query(409,'PLAYER_NOT_BOUND');
      assert.equal((await change(false)).enabled,false);
      await query(403,'CONSENT_REQUIRED');
      await change(true);
    });
    await t.test('A full original V2, source switch, empty results and revocation',async()=>{
      await clearQuota();
      await sql`INSERT INTO identity.web_taiko_bindings VALUES
        (${run},1,42,'wahlap',1,${sync},NULL,'test'),(${run},2,42,'manual',0,${manual},${manual},NULL)`;
      await sql`INSERT INTO identity.taiko_manual_accounts VALUES (${run},${manual})`;
      const chart={id:1,songName:'Fixture',difficulty:'oni',totalNotes:100,subConstant1:7,mainConstant:9,
        subConstant2:11,stamina:8,handspeed:10,burst:12,complex:7,rhythm:6};
      const db={charts:new Map([['1:oni',chart]]),index:new Map(),identities:new Map([[101,1]]),meta:{}};
      const expected=calculateRandomRating([record,{...record,song_no:101,good_cnt:85}],new Map(),db).fullOriginal;
      const synced=await query(200,'OK');
      assert.deepEqual(synced,{id,rating:Number(expected.rating.toFixed(4)),model:'v2',sampleCount:1,source:'sync',scoresUpdatedAt:stamp});
      // Bindings migrated from QQ have no verified title; both synced sources still answer.
      await sql`UPDATE identity.web_taiko_bindings SET verified_title=NULL WHERE id=1`;
      assert.deepEqual(await query(200,'OK'),synced);
      await sql`UPDATE identity.web_taiko_bindings SET source='hiroba' WHERE id=1`;
      assert.deepEqual(await query(200,'OK'),synced);
      await sql`UPDATE identity.web_taiko_bindings SET source='wahlap',taiko_id='legacy nickname' WHERE id=1`;
      await query(409,'PLAYER_NOT_BOUND');
      await sql`UPDATE identity.web_taiko_bindings SET source='hiroba',taiko_id=${sync} WHERE id=1`;
      await clearQuota();
      await sql`UPDATE identity.web_taiko_bindings SET is_current=1-is_current`;
      const hand=await query(200,'OK');
      assert.equal(hand.source,'manual');
      assert.notEqual(hand.rating,synced.rating);
      fixture(manual,{songs:[{...record,good_cnt:60}]});
      assert.deepEqual(await query(200,'OK'),{...hand,rating:null,sampleCount:0});
      fixture(manual,{profile:{}});
      assert.deepEqual(await query(200,'OK'),{...hand,rating:null,sampleCount:0});
      fixture(manual,null);
      assert.deepEqual(await query(200,'OK'),{...hand,rating:null,sampleCount:0,scoresUpdatedAt:null});
      fixture(manual,{songs:'invalid'});
      await query(503,'UNAVAILABLE');
      await sql`INSERT INTO identity.web_taiko_binding_revocations VALUES (${run},2)`;
      await query(409,'PLAYER_NOT_BOUND');
      await sql`UPDATE identity.web_taiko_bindings SET is_current=1-is_current`;
      await change(false);
      await query(403,'CONSENT_REQUIRED');
      await change(true);
    });
    await t.test('the published A result for the synthetic QA play survives a catalog revision',async()=>{
      await clearQuota();
      // Public song 1, Oni. The same judgements on the isolated Viewer QA account give 11.3919.
      await sql`UPDATE da2_slim.chart SET notes=831`;
      await sql`UPDATE da2_catalog.chart_constant SET sub_constant_1=9.00548035864142,main_constant=10.0351220853869,
        sub_constant_2=11.4518634986278,stamina=7.8598319515651,handspeed=11.6114480934355,
        burst=12.749874001008,complex=6.60031571335826,rhythm=10.7063277765409`;
      await sql`UPDATE catalog.release SET revision='qa-public'`;
      const play={...record,high_score:940000,good_cnt:821,ok_cnt:9,ng_cnt:1};
      fixture(sync,{songs:[play]});
      assert.deepEqual(await query(200,'OK'),{
        id,rating:11.3919,model:'v2',sampleCount:1,source:'sync',scoresUpdatedAt:stamp,
      });
      await sql`DELETE FROM identity.web_taiko_binding_revocations`;
      await sql`UPDATE identity.web_taiko_bindings SET is_current=1-is_current`;
      fixture(manual,{songs:[play]});
      assert.deepEqual(await query(200,'OK'),{
        id,rating:11.3919,model:'v2',sampleCount:1,source:'manual',scoresUpdatedAt:stamp,
      });
      await sql`UPDATE identity.web_taiko_bindings SET is_current=1-is_current`;
    });
    await t.test('recheck authority after waiting and fail closed on a binding switch',async()=>{
      await clearQuota();
      fixture(sync,{songs:[record]},{signal:true,delay:300});
      for (const revoke of [true,false]) {
        const pending = revoke ? query(403,'CONSENT_REQUIRED') : query(503,'UNAVAILABLE');
        for (let i=0; i<100 && !existsSync(host+'/reading');i++) await wait(20);
        assert.ok(existsSync(host+'/reading'));
        unlinkSync(host+'/reading');
        if (revoke) await change(false);
        else await sql`UPDATE identity.web_taiko_bindings SET id=3 WHERE id=1`;
        await pending;
        if (revoke) await change(true);
      }
      await sql`UPDATE identity.web_external_identities SET remote_link_operation_id='new-pair'`;
      await query(403,'CONSENT_REQUIRED');
    });
    await t.test('slow score service returns a retryable 503 within the partner budget',async()=>{
      await clearQuota();
      await change(true);
      fixture(sync,{songs:[record]},{delay:8100});
      const start=performance.now();
      await query(503,'UNAVAILABLE');
      const elapsed=performance.now()-start;
      assert.ok(elapsed>=6800 && elapsed<8000, 'response ms '+elapsed);
    });
    await t.test('concurrent rolling limits, service limit and expiry',async()=>{
      await clearQuota();
      const other=JSON.stringify({id:hex(16)});
      const results=await Promise.allSettled(Array.from({length:10},()=>query(404,'NOT_FOUND',other)));
      for (const result of results) if (result.status==='rejected') throw result.reason;
      await query(429,'RATE_LIMITED',other);
      await sql`INSERT INTO identity.ourtaiko_rating_request
        SELECT ${run},${service},${hash('quota')},now() FROM generate_series(1,590)`;
      await query(429,'RATE_LIMITED');
      await sql`UPDATE identity.ourtaiko_rating_request SET requested_at=now()-interval '601 seconds'`;
      await query(404,'NOT_FOUND',other);
      assert.equal((await sql`SELECT FROM identity.ourtaiko_rating_request`).length,1);
    });
  });
