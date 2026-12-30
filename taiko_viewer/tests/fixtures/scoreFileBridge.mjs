// Offline byte-for-byte comparison against the historical file producer. Keep
// file protocol and directories inside the fixture. DA2 integration tests use
// the normal service client and the PostgreSQL bridge.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { getPublicationPython } from '../../server/infrastructure/taiko-publication/python.ts';

export async function withFileBridge(options, task) {
  const { identity, mode } = options;
  const { userdataDir: root, repoRoot } = globalThis.__accountScorePublicationFixture.config;
  assert.equal(identity, globalThis.__accountScorePublicationFixture.config.identity || 'synthetic');
  const child = spawn(getPublicationPython(), [
    '-I', '-m', 'taiko_store.bridge', '--root', root, '--identity', identity, '--mode', mode
  ], { cwd: repoRoot, stdio: ['pipe', 'pipe', 'inherit'], timeout: 60_000 });
  const exit = once(child, 'close');
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function call(request) {
    if (request) child.stdin.write(JSON.stringify(request) + '\n');
    const { done, value } = await lines.next();
    assert.ok(!done, 'file bridge closed');
    const response = JSON.parse(value);
    assert.ok(!response.error, response.kind);
    return response;
  }
  try {
    const ready = await call();
    assert.equal(ready.ready, true);
    assert.equal(ready.storage, undefined);
    const raw = ready.view ? null : await readFile(resolve(root, identity + 'data.json'), 'utf8').catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    const lease = {
      view: ready.view,
      currentOnly: raw === null ? undefined : {
        sha256: createHash('sha256').update(raw).digest('hex'), bytes: Buffer.byteLength(raw)
      },
      readObject: (key, ref, staged) => {
        if (!staged && key === 'current' && !lease.view && raw !== null) return raw;
        assert.match(ref.sha256, /^[a-f0-9]{64}$/);
        return readFile(resolve(root, '.taiko-publications', identity, 'objects', ref.sha256), 'utf8');
      },
      alive: () => child.exitCode === null,
      fileTimes: async key => (await call({ method: 'file-times', key })).times,
      put: async (key, body) => (await call({ method: 'put', key, body })).reference,
      remove: key => call({ method: 'remove', key }),
      async publish(params) {
        const result = await call({ method: 'publish', ...params });
        assert.equal(result.published, true);
        lease.view = result.view;
        return result.view;
      }
    };
    return await task(lease);
  } finally {
    child.stdin.end(JSON.stringify({ method: 'finish' }) + '\n');
    const [code] = await exit;
    assert.equal(code, 0);
  }
}
