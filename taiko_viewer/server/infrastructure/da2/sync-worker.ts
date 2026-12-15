import { accountRequest } from './account-channel.ts';
import { execFile } from 'node:child_process';
import { createError } from 'h3';

import { isolatedWorker } from './worker-environment.ts';
import { getTaikoPython } from '../../utils/taiko-python.ts';

export type SyncWorkerRequest = {
  requestId: string; requestHash: string; userId: number;
  binding: { id: string; taiko_id: string; source: string | null; manual_account_id?: string | null };
  targetIds: string[];
};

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

function decode(payload: {ok?: boolean; result?: unknown}, request?: SyncWorkerRequest): SyncOutcome {
  if (payload?.ok !== true || !payload.result || typeof payload.result !== 'object') throw unknownSync();
  const { status, targetIdsJson, resultsJson, originalBytes, compressedBytes } = payload.result as Record<string, any>;
  const targetIds = JSON.parse(targetIdsJson),
    results = JSON.parse(resultsJson);
  if (
    !Array.isArray(targetIds) || !targetIds.length ||
    (request && JSON.stringify(targetIds) !== JSON.stringify(request.targetIds)) ||
    !Array.isArray(results) ||
    results.length !== targetIds.length ||
    results.some((r, i) => r?.targetId !== targetIds[i] || typeof r.ok !== 'boolean') ||
    status !== (results.every((r) => r.ok) ? 'success' : results.some((r) => r.ok) ? 'partial' : 'failed') ||
    [originalBytes, compressedBytes].some((n) => !Number.isSafeInteger(n) || n < 0 || n > 4294967295)
  )
    throw unknownSync();
  const {logId, completedAt} = payload.result as Record<string, any>;
  return { status, targetIds, results, originalBytes, compressedBytes, logId, completedAt };
}

export async function hirobaReceipt(request: Pick<SyncWorkerRequest, 'userId'|'requestId'|'requestHash'|'binding'>,
    credential: string) {
  const { hirobaAccount } = await import('./principal-proxy.ts');
  const result = await hirobaAccount(request.userId, credential, request, true);
  return result ? decode({ok:true, result}) : undefined;
}

/** No legacy credentials, Python search paths, receiver service or inherited runtime roots. */
export function invokeWorker(request: SyncWorkerRequest, credential?: string) {
  if (process.env.TAIKO_DA2_MODE === 'production') {
    if (request.binding.source === 'hiroba') {
      return import('./principal-proxy.ts')
        .then(({hirobaAccount}) => hirobaAccount(request.userId, credential || '', request, false))
        .then(result => decode({ok:true, result}, request));
    }
    return accountRequest<unknown>('sync', { ...request, credential })
      .then(result => decode({ok:true, result}, request));
  }
  return new Promise<SyncOutcome>((resolve, reject) => {
    const child = execFile(
      getTaikoPython(),
      ['-I', '-B', '-m', 'taiko_bot.cli.account_sync_cli'],
      { ...isolatedWorker(), maxBuffer: 65536, timeout: 180000, killSignal: 'SIGKILL' },
      (error, output) => {
        if (error) return reject(unknownSync());
        try {
          resolve(decode(JSON.parse(output), request));
        } catch {
          reject(unknownSync());
        }
      },
    );
    child.stdin!.on('error', () => reject(unknownSync()));
    child.stdin!.end(JSON.stringify(request));
  });
}
