import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,appendFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createTrafficStore} from '../server/utils/admin/traffic-store.ts';
import {closePostgres,transaction} from '../server/infrastructure/da2/connection.ts';
import postgres from 'postgres';

const isolated=process.env.DA2_TEST_DB==='da2_final_test' && process.env.TAIKO_DA2_MODE===undefined;
test('PG traffic: rollback, concurrency, replay, minute boundary and privacy',{skip:!isolated},async(t)=>{
  t.after(closePostgres);
  const path=join(await mkdtemp(join(tmpdir(),'traffic-')),'access.log');
  const store=createTrafficStore(path,['^/$']);
  const now=Date.parse('2026-11-06T03:08:30Z');
  const line=(t,ip='192.0.2.1')=>`${ip} - - [${t} +0800] "GET / HTTP/1.1" 200 5 "-" "Mozilla/5.0"\n`;
  // Just outside/inside the exact minute boundary, same visitor in two hours.
  await writeFile(path,line('05/Nov/2026:11:07:59')+line('05/Nov/2026:11:08:00')+line('06/Nov/2026:10:01:00')+line('06/Nov/2026:11:07:00','192.0.2.2')+line('06/Nov/2026:11:08:00','192.0.2.3'));
  await Promise.all([store.ingest(now),store.ingest(now)]);
  let s=await store.snapshot(now);assert.equal(s.pagePv24h,3);assert.equal(s.pageUv24h,2);assert.equal(s.quality.complete24h,true);assert.equal(s.quality.status,'ready');
  await store.ingest(now);assert.equal((await store.snapshot(now)).pagePv24h,3,'retry is idempotent');
  assert.equal((await store.snapshot(now+180000)).quality.status,'stale');
  for(let i=0;i<19;i++)await appendFile(path,line('06/Nov/2026:11:07:05','192.0.2.2'));
  await store.ingest(now);s=await store.snapshot(now);assert.equal(s.pagePv24h,2);assert.equal(s.quality.suspected24h,20);
  assert.equal(s.quality.rawRequests24h,s.pagePv24h+s.quality.suspected24h+s.quality.excluded24h);

  // Only after transaction() has validated the dedicated scratch cluster.
  const sql=postgres({host:process.env.DA2_TEST_SOCKET,port:Number(process.env.DA2_TEST_PORT),
    database:'da2_final_test',username:'da2_admin',ssl:false,max:1});
  t.after(()=>sql.end());
  await sql`CREATE OR REPLACE FUNCTION admin.fail_traffic() RETURNS trigger LANGUAGE plpgsql AS
    $$ BEGIN RAISE EXCEPTION 'synthetic failure'; END $$`;
  await sql`CREATE TRIGGER fail_traffic BEFORE UPDATE ON admin.web_admin_ingest_state
    FOR EACH ROW EXECUTE FUNCTION admin.fail_traffic()`;
  try {
    await appendFile(path,line('06/Nov/2026:11:06:00','192.0.2.4'));
    await assert.rejects(store.ingest(now),{code:'P0001'});
    assert.equal((await store.snapshot(now)).pagePv24h,2);
  } finally {
    await sql`DROP TRIGGER fail_traffic ON admin.web_admin_ingest_state`;
    await sql`DROP FUNCTION admin.fail_traffic()`;
  }
  await store.ingest(now);
  s=await store.snapshot(now);
  assert.equal(s.pagePv24h,3);
  assert.equal(s.pageUv24h,2);
  await transaction('admin',async(tx,run)=>{
    const [row]=await tx`SELECT count(*) AS n FROM admin.web_admin_access_rollups WHERE run_id=${run} AND extra_json LIKE '%192.0.2.%'`;
    assert.equal(Number(row.n),0);
  });
});
