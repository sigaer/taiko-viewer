// Test-only bridge peer. It rejects all operations except reading the current snapshot.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';

assert.equal(process.env.DA2_TEST_DB, 'da2_ourtaiko_test');
assert.equal(process.cwd(), process.env.DA2_TEST_SOCKET);
const arg = key => process.argv[process.argv.indexOf(key) + 1];
assert.equal(arg('--mode'), 'read');
const identity = arg('--identity');
const {payload, delay = 0, signal, mtime} = JSON.parse(readFileSync(identity + '.fixture', 'utf8'));
const send = data => console.log(JSON.stringify(data));
const bytes = Buffer.from(JSON.stringify(payload));
const ref = {sha256:createHash('sha256').update(bytes).digest('hex'), bytes:bytes.length};
if (signal) writeFileSync('reading', '1');
if (delay) await wait(delay);
send({ready:true,schema:1,storage:'postgres',view:payload ? {identity,files:{current:ref}} : null});
for await (const line of createInterface({input:process.stdin})) {
  const {method,key} = JSON.parse(line);
  if (method === 'finish') {send({}); break;}
  assert.equal(key, 'current');
  if (method === 'read-object') send({...ref,offset:0,chunk:bytes.toString('base64')});
  else if (method === 'file-times') send({times:{mtime,ctime:mtime}});
  else throw Error('Unexpected bridge request');
}
