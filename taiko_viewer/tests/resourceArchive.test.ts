import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { mkdtemp, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { getFileInfo } from '../server/services/content/resourceArchive.ts';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');

test('bundle and resource checksums survive a cold request but expire on atomic replacement', async t => {
  const root = await mkdtemp(join(tmpdir(), 'taiko-archive-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const streams = t.mock.method(fs, 'createReadStream');
  const path = join(root, 'taiko-bot-assets.zip');
  const published = new Date('2026-10-09T12:30:00Z');
  await writeFile(path, 'first');
  await utimes(path, published, published);
  const s = await stat(path, { bigint: true });
  await writeFile(path + '.sha256', `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs} ${digest('first')}\n`);
  assert.deepEqual(await getFileInfo(path), {
    filename: 'taiko-bot-assets.zip', size: 5, updatedAt: published.toISOString(), sha256: digest('first')
  });
  assert.equal(streams.mock.callCount(), 0);

  // Same name, same size and even the same mtime, with the old checksum still on disk.
  await writeFile(path + '.new', 'other');
  await utimes(path + '.new', published, published);
  await rename(path + '.new', path);
  assert.equal((await getFileInfo(path)).sha256, digest('other'));
  assert.equal((await getFileInfo(path)).sha256, digest('other'));
  assert.equal(streams.mock.callCount(), 1);
});

test('older archives and malformed checksums retain direct hashing', async t => {
  const root = await mkdtemp(join(tmpdir(), 'taiko-archive-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const name of ['core', 'fumens']) {
    const path = join(root, `taiko-bot-${name}-assets.zip`);
    await writeFile(path, name);
    if (name === 'fumens') {
      const s = await stat(path, { bigint: true });
      await writeFile(path + '.sha256', `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs} bad\n`);
    }
    assert.equal((await getFileInfo(path)).sha256, digest(name));
  }
  await assert.rejects(getFileInfo(join(root, 'missing')), { code: 'ENOENT' });
});
