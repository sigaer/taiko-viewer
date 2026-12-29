import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

const forward = mock.fn(async (_event, operation, payload) => ({ operation, payload }));
mock.module('../server/infrastructure/da2/principal-proxy.ts', { exports: { principalProxy: forward } });
const { runQqMigration } = await import('../server/services/account/qq-migration.ts');

test('official sender can request QQ binding with just a number', async () => {
  const identityKey = 'qq_official:Sender_';
  const result = await runQqMigration({}, 'migrate', { identityKey, qq: '12345' });
  assert.deepEqual(result, {
    operation: 'qq', payload: { action: 'migrate', principal: identityKey, qq: '12345', code: '' }
  });
});

test('reject malformed input and a different numeric OneBot account before forwarding', async () => {
  forward.mock.resetCalls();
  for (const override of [{ qq: '01234' }, { code: 'bad' }, { code: null }, { identityKey: 'onebot_v11:67890' }]) {
    const input = { identityKey: 'qq_official:Sender_', qq: '12345', ...override };
    await assert.rejects(runQqMigration({}, 'migrate', input), { statusCode: 400 });
  }
  assert.equal(forward.mock.callCount(), 0);
});
