import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import {randomUUID} from 'node:crypto';
import { closePostgres } from '../server/infrastructure/da2/connection.ts';
import { changeRelationship } from '../server/infrastructure/da2/relationships.ts';
import {supportList} from '../server/infrastructure/da2/account-reads.ts';
import {createTicket,postMessage,detail,review,resolveTicketId} from '../server/infrastructure/da2/tickets.ts';

after(closePostgres);
const isolated = process.env.DA2_TEST_DB === 'da2_final_test' && process.env.TAIKO_DA2_MODE === undefined;
test('support ownership, retry, staff response and closure', {skip: !isolated}, async () => {
  const data={title:'Test',category:'bug',contact:null,content:'Test message'};
  const key=randomUUID();
  const {id,created}=await createTicket(11,data,key);
  assert.equal(created,true);
  assert.deepEqual(await createTicket(11,data,key),{id,created:false});
  await assert.rejects(detail(id,12,false),{statusCode:404});
  const {ticket_no: number} = (await review('open')).find(r=>r.id===id);
  assert.equal(await resolveTicketId(number,11,false),id);
  assert.equal(await resolveTicketId(id,12,true),id);
  await assert.rejects(resolveTicketId(number,12,false),{statusCode:404});
  await assert.rejects(resolveTicketId(id,12,false),{statusCode:404});
  assert.equal((await supportList(11)).find(r=>r.id===id).ticket_no,number);
  await postMessage(11,id,false,'second',false,randomUUID());
  await postMessage(12,id,true,'reply',true,randomUUID());
  const result=await detail(id,11,false);
  assert.equal(result.row.status,'closed');
  assert.equal(result.row.ticket_no,number);
  // Messages use the community sequence, never the public ticket counter.
  const next = await Promise.all([11,12].map(user=>createTicket(user,data,randomUUID())));
  const numbers = (await review('open')).filter(r=>next.some(t=>t.id===r.id)).map(r=>r.ticket_no);
  assert.deepEqual(numbers.sort((a,b)=>a-b),[number+1,number+2]);
  assert.equal(result.messages.length,2);
  assert.equal(result.messages[1].username,'usr12');
  await assert.rejects(postMessage(11,id,false,'late',false,randomUUID()),{statusCode:400});
});
test('follow, reciprocal block and unblock serialize both directions', {skip: !isolated}, async () => {
  const change=changeRelationship;
  await change(12,11,'block',false);
  await Promise.all([change(11,12,'follow',true),change(11,12,'follow',true)]);
  const {relationship:r}=await change(12,11,'block',true);
  assert.ok(r.isBlocked && !r.isFollowedBy);
  await assert.rejects(change(11,12,'follow',true),{statusCode:400});
  assert.equal((await change(12,11,'block',false)).relationship.isBlocked,false);
});
import * as grants from '../server/infrastructure/da2/grants.ts';

test('approved client, verified binding, consent, owner boundaries and revocation', {skip:!isolated}, async()=>{
 const check=async()=>{};
 await assert.rejects(grants.register('11','demo',check),{status:403});
 const {client}=await grants.register('12','demo',check);
 const id=client.clientId;
 assert.equal((await grants.clients('12',null)).clients[0].clientId,id);
 await assert.rejects(grants.issue('13','15',id,['account:read'],null,check),{status:403});
 const row=await grants.issue('11','15',id,['account:read'],null,check);
 const proof={clientId:id,credentialHash:'a'.repeat(64),tokenId:'16'};
 assert.equal((await grants.proof(proof,row.player_id)).revision,row.revision);
 assert.equal((await grants.list('11',null)).rows[0].grant_id,row.grant_id);
 await assert.rejects(grants.revoke('12',row.grant_id,check),{status:403});
 await grants.revoke('11',row.grant_id,check);
 await assert.rejects(grants.proof(proof,row.player_id),{status:403});
 await grants.disable('12',id,check);
});

import {readSongLocks,setSongLock} from '../server/infrastructure/da2/song-locks.ts';
test('song lock ownership, duplicate request and unlock', {skip:!isolated}, async()=>{
  const source={id:15,taiko_id:'99000000001'};
  await assert.rejects(setSongLock(12,source,7,4,true),{statusCode:409});
  await Promise.all([setSongLock(11,source,7,4,true),setSongLock(11,source,7,4,true)]);
  assert.deepEqual(await readSongLocks(11,source.taiko_id),new Set(['7:4']));
  assert.equal((await readSongLocks(12,source.taiko_id)).size,0);
  await setSongLock(11,source,7,4,false);
  assert.equal((await readSongLocks(11,source.taiko_id)).size,0);
});

import {createHash} from 'node:crypto';
import {identity} from '../server/infrastructure/da2/identity.ts';
import {appendAudit,auditPage} from '../server/infrastructure/da2/admin.ts';
test('OIDC consent is single use and session revocation invalidates bound grants',{skip:!isolated},async()=>{
  const {consent,postgresAdapter}=await import('../server/infrastructure/da2/oidc.ts');
  const token=randomUUID();
  const hash=value=>createHash('sha256').update(value).digest('hex');
  const account={subject:'11',sessionHash:hash(token)};
  const interaction=randomUUID(),csrf=hash(randomUUID());
  await identity.issue(token,11,new Date(Date.now()+60000),'invalid');
  assert.ok(await consent.offer(interaction,csrf,account));
  assert.equal(await consent.take(interaction,hash('wrong'),account),false);
  assert.ok(await consent.take(interaction,csrf,account));
  assert.equal(await consent.take(interaction,csrf,account),false);
  const Adapter=postgresAdapter(new Set(['Grant']),()=>account);
  const grants=new Adapter('Grant');
  await grants.upsert(interaction,{accountId:'11'},60);
  assert.equal((await grants.find(interaction)).accountId,'11');
  await identity.revoke(token);
  assert.equal(await grants.find(interaction),undefined);
  await assert.rejects(consent.offer(interaction,csrf,account));
});
test('admin audit stores and filters the actor and target',{skip:!isolated},async()=>{
  const targetKey=randomUUID();
  const data={actorType:'user',actorId:'11',source:'internal',targetType:'thread',targetKey,action:'update',after:{status:'hidden'}};
  const id=await appendAudit(data,JSON.stringify);
  const page=await auditPage({keyword:targetKey,source:data.source,action:data.action,targetType:data.targetType,excludeActions:[],pageSize:10,offset:0});
  assert.equal(page.total,1);
  assert.equal(page.rows[0].id,id);
  assert.deepEqual(JSON.parse(page.rows[0].after_json),data.after);
});
