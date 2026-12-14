import { createConnection } from 'node:net';
import type { SyncWorkerRequest } from '../account/sync-worker-runner.ts';
import { acceptanceTarget } from './acceptance.ts';

export function writeTrialRequest(request: SyncWorkerRequest) {
  if (acceptanceTarget().database !== 'taiko_da2_wave4') throw Error('Wrong worker scope');
  const data = JSON.stringify(request) + '\n';
  if (Buffer.byteLength(data) > 16384) throw Error('Oversize request');
  return new Promise<string>((resolve, reject) => {
    const client = createConnection('/run/taiko-da2-wave4-sync.sock');
    let result = '';
    client.setTimeout(45000, () => client.destroy(Error('Worker timeout')));
    client.setEncoding('utf8');
    client.on('connect', () => client.end(data));
    client.on('data', (chunk) => {
      result += chunk;
      if (Buffer.byteLength(result) > 65536) client.destroy(Error('Oversize response'));
    });
    client.once('error', reject);
    client.once('end', () => resolve(result));
  });
}
