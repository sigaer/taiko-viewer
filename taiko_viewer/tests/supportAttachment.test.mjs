import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openTicketAttachment } from '../server/services/support/attachment.ts';

test('support ZIP is specific to its owner and internal ticket and expires after seven days', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ticket-file-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, '1000000001-11.zip');
  await writeFile(path, 'sample');
  const open = (id, user) => openTicketAttachment(id, user, dir);
  const missing = { statusCode: 404 };
  const { file, size } = await open(1000000001, 11);
  try {
    assert.equal(size, 6);
    assert.equal(await file.readFile('utf8'), 'sample');
  } finally {
    await file.close();
  }
  await assert.rejects(open(1000000001, 12), missing);
  await assert.rejects(open(1000000002, 11), missing);
  await assert.rejects(open('../1000000001', 11), missing);
  await symlink(path, join(dir, '99-11.zip'));
  await assert.rejects(open(99, 11), missing);
  const old = new Date(Date.now() - 7 * 86400000);
  await utimes(path, old, old);
  await assert.rejects(open(1000000001, 11), missing);
});
