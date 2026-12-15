import { accountRequest } from './account-channel.ts';
import { writeTrialRequest } from './sync-channel.ts';
import { execFile } from 'node:child_process';
import { createError } from 'h3';
import type { SyncWorkerRequest } from '../account/sync-worker-runner.ts';
import { isolatedWorker } from './worker-environment.ts';
import { getTaikoPython } from '../../utils/taiko-python.ts';

export const unknownSync = () =>
  createError({ statusCode: 503, statusMessage: '同步结果待核对，请勿重复提交。' });
export type SyncOutcome = {
  status: string;
  targetIds: string[];
  results: unknown[];
  originalBytes: number;
  compressedBytes: number;
  logId?: number;
  completedAt?: string;
};

function decode(output: string, request: SyncWorkerRequest): SyncOutcome {
  const payload = JSON.parse(output);
  if (payload?.ok !== true) throw unknownSync();
  const { status, targetIdsJson, resultsJson, originalBytes, compressedBytes } = payload.result;
  const targetIds = JSON.parse(targetIdsJson),
    results = JSON.parse(resultsJson);
  if (
    JSON.stringify(targetIds) !== JSON.stringify(request.targetIds) ||
    !Array.isArray(results) ||
    results.length !== targetIds.length ||
    results.some((r, i) => r?.targetId !== targetIds[i] || typeof r.ok !== 'boolean') ||
    status !== (results.every((r) => r.ok) ? 'success' : results.some((r) => r.ok) ? 'partial' : 'failed') ||
    [originalBytes, compressedBytes].some((n) => !Number.isSafeInteger(n) || n < 0 || n > 4294967295)
  )
    throw unknownSync();
  const {logId, completedAt} = payload.result;
  return { status, targetIds, results, originalBytes, compressedBytes, logId, completedAt };
}

/** No legacy credentials, Python search paths, receiver service or inherited runtime roots. */
export function invokeWorker(request: SyncWorkerRequest, credential?: string) {
  if (process.env.TAIKO_DA2_WRITE_TRIAL !== undefined)
    return writeTrialRequest(request).then(output=>decode(output,request)).catch(()=>{throw unknownSync()});
  if (process.env.TAIKO_DA2_MODE === 'production') {
    return accountRequest<unknown>('sync', { ...request, credential })
      .then(value => decode(JSON.stringify({ ok: true, result: value }), request));
  }
  return new Promise<SyncOutcome>((resolve, reject) => {
    const child = execFile(
      getTaikoPython(),
      ['-I', '-B', '-m', 'taiko_bot.cli.account_sync_cli'],
      { ...isolatedWorker(), maxBuffer: 65536, timeout: 180000, killSignal: 'SIGKILL' },
      (error, output) => {
        if (error) return reject(unknownSync());
        try {
          resolve(decode(output, request));
        } catch {
          reject(unknownSync());
        }
      },
    );
    child.stdin!.on('error', () => reject(unknownSync()));
    child.stdin!.end(JSON.stringify(request));
  });
}
