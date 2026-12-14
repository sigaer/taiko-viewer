import assert from 'node:assert/strict';
import { readDocument, writeDocument } from '../server/infrastructure/da2/document.ts';

export async function verifyDocuments(transaction, Adapter) {
  const adapter = new Adapter('Interaction');
  assert.deepEqual(await adapter.find('promoted'), { x: [1, true, null] });
  const payload = {
    uid: 'promoted',
    ['__proto__']: { safe: true },
    '/~': Array.from({ length: 13 }, (_, i) => i),
    '': [false, {}, [], null, '', 0.001, 1e-8],
  };
  await adapter.upsert('promoted', payload, 60);
  assert.deepEqual(await adapter.findByUid('promoted'), payload);
  await adapter.destroy('promoted');
  assert.equal(await adapter.find('promoted'), undefined);

  for (const malformed of [Array(3), Number.MAX_SAFE_INTEGER + 1, NaN, new Date()]) {
    await assert.rejects(
      transaction('product', (sql, run) => writeDocument(sql, 'product', run, malformed)),
      /document/,
    );
  }
  for (const [path, number] of [
    ['/2', '1'],
    ['/01', '1'],
    ['/0', null],
    ['/0', '9007199254740993'],
    ['/0', '1.0000000000000001'],
    ['/~2', '1'],
  ]) {
    await assert.rejects(
      transaction('product', async (sql, run) => {
        const id = await writeDocument(sql, 'product', run, [1]);
        await sql`INSERT INTO product.document_node
       (run_id,partition_key,document_id,path,kind,numeric_text)
       VALUES(${run},'runtime',${id},${path === '/0' ? '/1' : path},'number',${number})`;
        await readDocument(sql, 'product', run, 'runtime', id);
      }),
      /document/,
    );
  }
}
