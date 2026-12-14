import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { closePostgres } from '../server/infrastructure/da2/connection.ts';
import { ratingInputs } from '../server/infrastructure/da2/rating.ts';

const chart = 'TITLE:Rating test\nBPM:180\nCOURSE:Oni\nLEVEL:8\n#START\n12121212,\n11221122,\n#END\n';
const runtime = resolve('.tja-runtime');

function calculate(root, header) {
  const sql = header === undefined ? [] : ['--sql-calibration'];
  return JSON.parse(
    execFileSync('/usr/bin/python3', ['-B', join(root, 'calculate.py'), process.execPath, 'auto', ...sql], {
      input: (header === undefined ? '' : JSON.stringify(header) + '\n') + chart,
      env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' },
      timeout: 15000,
    }),
  );
}

test(
  'SQL calibration matches the pinned calculator with all JSON removed from the worker',
  { skip: !process.env.TAIKO_DA2_RUN_ID },
  async () => {
    const target = mkdtempSync(join(tmpdir(), 'da2-rating-'));
    try {
      const input = await ratingInputs();
      const baseline = calculate(runtime);
      assert.equal(Object.keys(baseline.charts[0].constants).length, 8);
      cpSync(runtime, target, { recursive: true, filter: (path) => !path.endsWith('.json') });
      assert.deepEqual(calculate(target, input), baseline);
      assert.ok(calculate(target, { ...input, artifact: '0'.repeat(64) }).error);
      assert.ok(calculate(target, { ...input, values: {} }).error);
    } finally {
      await closePostgres();
      rmSync(target, { force: true, recursive: true });
    }
  },
);
