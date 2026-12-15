import type postgres from "postgres";
import { RequestNotSent } from './account-channel.ts';
import { createHash } from 'node:crypto';
import { createError } from 'h3';
import { enterPrivateWorker, leavePrivateWorker } from '../account/private-worker-admission.ts';
import type { SyncLogRow } from '../../internal/account/shared.ts';
import { transaction, numericId, type Tx } from './connection.ts';
import { readDocument } from './document.ts';
import { hirobaReceipt, invokeWorker, unknownSync, type SyncOutcome, type SyncWorkerRequest } from './sync-worker.ts';

function logHash(log: SyncLogRow) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        status: log.status,
        targetIdsJson: log.target_ids_json,
        resultsJson: log.result_json,
        originalBytes: log.original_bytes,
        compressedBytes: log.compressed_bytes,
      }),
    )
    .digest('hex');
}

// The signed legacy log used this exact field order. Relational document paths
// have no insertion order. Only the sealed core import uses this wire format.
const legacyFields = ['targetId','label','ok','statusCode','message','receivedBytes','decompressedBytes','songCount'];
function legacyResults(results: unknown) {
  if (!Array.isArray(results)) throw unknownSync();
  return JSON.stringify(results.map((row) => {
    if (!row || typeof row !== 'object' || Object.keys(row).length !== legacyFields.length ||
        !legacyFields.every((field) => Object.hasOwn(row, field))) throw unknownSync();
    return Object.fromEntries(legacyFields.map((field)=>[field,row[field]]));
  }));
}

// JSONB preserves array order, but object key order is not part of its contract.
function canonical(value: unknown) {
  return JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(k => [k, item[k]]))
      : item);
}

function logRow(row: Record<string, any>, targetIds: string, results: string): SyncLogRow {
  return {
    id: numericId(row.id), user_id: numericId(row.user_id), taiko_id: row.taiko_id,
    status: row.status, target_ids_json: targetIds, result_json: results,
    original_bytes: Number(row.original_bytes), compressed_bytes: Number(row.compressed_bytes),
    created_at: row.created_at.toISOString(), updated_at: row.updated_at.toISOString(),
  };
}

async function load(sql: Tx, run: string, userId: number, id?: number, taikoId?: string): Promise<SyncLogRow | null> {
  const [row] = await sql`SELECT l.*, EXISTS (SELECT FROM product.web_data_sync_receipts r
      WHERE (r.run_id,r.user_id,r.taiko_id,r.log_id)=(l.run_id,l.user_id,l.taiko_id,l.id)) AS signed
    FROM product.web_data_sync_logs l WHERE run_id=${run} AND user_id=${numericId(userId)}
    ${id === undefined ? sql`` : sql`AND id=${id}`}
    ${taikoId === undefined ? sql`` : sql`AND taiko_id=${taikoId}`}
    ORDER BY created_at DESC,id DESC LIMIT 1`;
  if (!row) return null;
  if (row.target_ids != null) return logRow(row, canonical(row.target_ids), row.signed_results ?? canonical(row.results));

  const targets = await readDocument(sql, 'product', run, row.partition_key, row.target_ids_json_document);
  const results = await readDocument(sql, 'product', run, row.partition_key, row.result_json_document);
  const imported = row.partition_key.startsWith('core/web_data_sync_logs/') && row.signed;
  return logRow(row, JSON.stringify(targets), imported ? legacyResults(results) : JSON.stringify(results));
}

export const lastSyncLog = (userId: number, taikoId?: string) => transaction('product', async (sql, run) => {
  await reconcile(sql,run,userId);
  return load(sql,run,userId,undefined,taikoId);
});

export async function latestSyncTime(userId: number) {
  return transaction('product', async (sql, run) => {
    const [latest] = await sql`SELECT max(created_at) AS stamp FROM product.web_data_sync_logs
      WHERE run_id=${run} AND user_id=${numericId(userId)}`;
    return latest.stamp?.getTime() ?? 0;
  });
}

async function record(sql: Tx, run: string, result: SyncOutcome, userId: number, taikoId: string) {
  const [row] = await sql`INSERT INTO product.web_data_sync_logs
    (run_id,partition_key,id,user_id,taiko_id,status,target_ids,results,
      original_bytes,compressed_bytes,created_at,updated_at)
    VALUES (${run},'runtime',coalesce(${result.logId ?? null}::numeric,nextval('product.sync_log_seq')),
      ${numericId(userId)},${taikoId},${result.status},${sql.json(result.targetIds)},
      ${sql.json(result.results as postgres.JSONValue)},${result.originalBytes},${result.compressedBytes},
      coalesce(${result.completedAt ?? null}::timestamptz,now()),coalesce(${result.completedAt ?? null}::timestamptz,now()))
    RETURNING *`;
  return logRow(row, canonical(row.target_ids), canonical(row.results));
}

export function insertLog(result: SyncOutcome & { userId: number; taikoId: string }) {
  return transaction('product', (sql, run) => record(sql, run, result, result.userId, result.taikoId));
}

// The worker durably records its outcome with the score. The public log
// can be regenerated after a socket interruption or a failed log projection.
async function finish(sql: Tx, run: string, userId: number, id: string, taikoId: string, result: SyncOutcome) {
  const log = await record(sql, run, result, userId, taikoId);
  const saved = await sql`UPDATE product.web_data_sync_receipts SET log_id=${log.id}, log_hash=${logHash(log)}
    WHERE run_id=${run} AND request_id=${id} AND user_id=${userId} AND taiko_id=${taikoId} AND log_id IS NULL`;
  if (saved.count !== 1) throw unknownSync();
  return log;
}

async function reconcile(sql: Tx, run: string, userId: number) {
  const rows = await sql`SELECT request_id,taiko_id,outcome FROM product.web_data_sync_receipts
    WHERE run_id=${run} AND user_id=${userId} AND log_id IS NULL AND outcome IS NOT NULL FOR UPDATE`;
  for (const {request_id,taiko_id,outcome} of rows) {
    await finish(sql,run,userId,request_id,taiko_id,{...outcome,
      targetIds:JSON.parse(outcome.targetIdsJson),results:JSON.parse(outcome.resultsJson)});
  }
}

export async function recoverSyncLog(signal: AbortSignal) {
  if (signal.aborted) return;
  await transaction('product', async (sql,run) => {
    const [row] = await sql`SELECT user_id FROM product.web_data_sync_receipts
      WHERE run_id=${run} AND log_id IS NULL AND outcome IS NOT NULL
      ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`;
    if (row && !signal.aborted) await reconcile(sql,run,numericId(row.user_id));
  });
}

async function recover(request: SyncWorkerRequest, result?: SyncOutcome) {
  const {requestId,requestHash,userId,binding} = request;
  return transaction('product', async (sql,run) => {
    const [receipt] = await sql`SELECT log_id,log_hash,outcome FROM product.web_data_sync_receipts
      WHERE run_id=${run} AND request_id=${requestId} AND request_hash=${requestHash}
        AND user_id=${userId} AND taiko_id=${binding.taiko_id} FOR UPDATE`;
    if (!receipt) throw unknownSync();
    if (receipt.log_id) {
      const prior = await load(sql,run,userId,numericId(receipt.log_id));
      if (!prior || prior.taiko_id !== binding.taiko_id || logHash(prior)!==receipt.log_hash) throw unknownSync();
      return prior;
    }
    const saved = receipt.outcome;
    const value = saved ? {...saved, targetIds:JSON.parse(saved.targetIdsJson),results:JSON.parse(saved.resultsJson)} : result;
    if (!value) throw unknownSync();
    return finish(sql,run,userId,requestId,binding.taiko_id,value);
  });
}

async function reserve(request: SyncWorkerRequest, cooldownMs: number) {
  const { requestId, requestHash, userId, binding } = request;
  return transaction('product', async (sql, run) => {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${run + '/sync/' + userId},0))`;
    await reconcile(sql,run,userId);
    const [receipt] = await sql`SELECT * FROM product.web_data_sync_receipts
      WHERE run_id=${run} AND request_id=${requestId} FOR SHARE`;
    if (receipt) {
      if (
        receipt.request_hash !== requestHash ||
        numericId(receipt.user_id) !== userId ||
        receipt.taiko_id !== binding.taiko_id
      )
        throw createError({ statusCode: 409, statusMessage: '同步请求已变更。' });
      if (!receipt.log_id) throw unknownSync();
      const log = await load(sql, run, userId, numericId(receipt.log_id));
      if (!log || log.taiko_id !== binding.taiko_id || logHash(log) !== receipt.log_hash) throw unknownSync();
      return log;
    }
    const [pending] = await sql`SELECT FROM product.web_data_sync_receipts
      WHERE run_id=${run} AND user_id=${userId} AND log_id IS NULL LIMIT 1`;
    if (pending) throw unknownSync();
    const [last] = await sql`SELECT created_at FROM product.web_data_sync_logs
      WHERE run_id=${run} AND user_id=${userId} ORDER BY created_at DESC,id DESC LIMIT 1`;
    if (last) {
      const until = last.created_at.getTime() + cooldownMs;
      const remainingSeconds = Math.ceil((until - Date.now()) / 1000);
      if (remainingSeconds > 0)
        throw createError({
          statusCode: 429,
          statusMessage: '同步冷却中',
          data: { remainingSeconds, availableAt: new Date(until).toISOString() },
        });
    }
    await sql`INSERT INTO product.web_data_sync_receipts
      (run_id,partition_key,request_id,request_hash,user_id,taiko_id,created_at)
      VALUES (${run},'runtime',${requestId},${requestHash},${userId},${binding.taiko_id},now())`;
    return null;
  });
}

export function localTargets() {
  return transaction('control', async (sql, run) => {
    const rows = await sql`SELECT id,label,description FROM control.sync_target
          WHERE run_id=${run} AND kind='local' ORDER BY ordinal`;
    if (!rows.length) throw Error('Missing local sync target');
    return rows.map(({ id, label, description }) => ({
      id: String(id),
      label: String(label),
      description: String(description),
    }));
  });
}

// A lost proxy response is recoverable from the Bot's existing atomic receipt.
// This lookup is read-only upstream, even after a Viewer restart.
export async function recoverHirobaLog(userId: number, sid: string, credential: string) {
  const [pending] = await transaction('product', (sql, run) => sql`SELECT request_id,request_hash
    FROM product.web_data_sync_receipts WHERE run_id=${run} AND user_id=${userId}
      AND taiko_id=${sid} AND log_id IS NULL AND outcome IS NULL LIMIT 1`);
  if (!pending) return;
  const request = {userId, requestId:pending.request_id, requestHash:pending.request_hash,
    binding:{id:'',source:'hiroba',taiko_id:sid}};
  const result = await hirobaReceipt(request, credential);
  if (result) await recover({...request, targetIds:result.targetIds}, result);
}

export async function syncOnce(request: SyncWorkerRequest, cooldownMs: number, credential?: string, receiptOnly = false) {
  const hiroba = request.binding.source === 'hiroba' && credential;
  if (hiroba) await recoverHirobaLog(request.userId, request.binding.taiko_id, hiroba);
  if (receiptOnly) return recover(request);
  const allowed = new Set((await localTargets()).map((target) => target.id));
  if (
    !request.targetIds.length ||
    request.targetIds.length > 64 ||
    new Set(request.targetIds).size !== request.targetIds.length ||
    request.targetIds.some((id) => !allowed.has(id) || !/^[A-Za-z0-9_-]{1,128}$/.test(id))
  )
    throw createError({ statusCode: 400, statusMessage: '同步目标无效。' });
  await enterPrivateWorker();
  try {
    const prior = await reserve(request, cooldownMs);
    if (prior) return prior;
    let result: SyncOutcome | undefined;
    try {
      result = await invokeWorker(request, credential);
      return await recover(request, result);
    } catch (error) {
      if (error instanceof RequestNotSent) {
        await transaction("product", async (sql) => {
          await sql`SELECT product.release_unsent(${request.requestId},${request.requestHash},
            ${request.userId},${request.binding.taiko_id})`;
        });
        throw createError({statusCode:503,statusMessage:"成绩服务暂不可用，请稍后重试"});
      }
      if (!result && hiroba) result = await hirobaReceipt(request, hiroba);
      if (!result) return recover(request);
      if (hiroba) return recover(request, result);
      // The returned ID and timestamp were allocated and committed in the
      // source transaction. Never fabricate a log for an unknown operation.
      if (!result.logId || !result.completedAt) throw error;
      console.warn('[account-sync] log projection pending');
      return {
        id: result.logId, user_id: request.userId, taiko_id: request.binding.taiko_id,
        status: result.status, target_ids_json: canonical(result.targetIds),
        result_json: canonical(result.results), original_bytes: result.originalBytes,
        compressed_bytes: result.compressedBytes, created_at: result.completedAt, updated_at: result.completedAt
      };
    }
  } finally {
    leavePrivateWorker();
  }
}
