import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { hirobaDress } from '../server/services/account/hiroba-dress.ts';

test('dress uses the fixed public CDN only and ignores oversized or unrelated responses',async t=>{
  let body = await sharp({create:{width:290,height:290,channels:4,background:'red'}}).png().toBuffer();
  let calls=0;
  t.mock.method(globalThis,'fetch',async (url:string, options:RequestInit) => {
    calls++;
    assert.equal(url,'https://img.taiko-p.jp/imgsrc.php?v=&kind=mydon&fn=mydon_123456789012');
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    return new Response(new Uint8Array(body),{headers:{'content-type':'image/png'}});
  });
  assert.equal(await hirobaDress('123/../evil'),undefined);
  assert.equal(calls,0);
  assert.deepEqual(await hirobaDress('123456789012'),body);
  body = Buffer.concat([body,Buffer.alloc(192*1024)]);
  assert.equal(await hirobaDress('123456789012'),undefined);
  body = Buffer.from('login');
  assert.equal(await hirobaDress('123456789012'),undefined);
});
