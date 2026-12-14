import { createHash } from 'node:crypto';
import { createError } from 'h3';
import { enterPrivateWorker, leavePrivateWorker } from '../account/private-worker-admission.ts';
import type { SyncWorkerRequest } from '../account/sync-worker-runner.ts';
import type { SyncLogRow } from '../../internal/account/shared.ts';
import { transaction, numericId, type Tx } from './connection.ts';
import { readDocument, writeDocument } from './document.ts';
import { invokeWorker, unknownSync, type SyncOutcome } from './sync-worker.ts';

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

async function load(sql: Tx, run: string, userId: number, id?: number): Promise<SyncLogRow | null> {
  const [row] =
    await sql`SELECT l.*, EXISTS (SELECT FROM product.web_data_sync_receipts r
      WHERE (r.run_id,r.user_id,r.taiko_id,r.log_id)=(l.run_id,l.user_id,l.taiko_id,l.id)) AS signed
    FROM product.web_data_sync_logs l WHERE run_id=${run} AND user_id=${numericId(userId)}
    ${id === undefined ? sql`` : sql`AND id=${id}`} ORDER BY created_at DESC,id DESC LIMIT 1`;
  if (!row) return null;
  const json = async (key: string) => {
    const value = await readDocument(sql, 'product', run, row.partition_key, key);
    return row.partition_key.startsWith('core/web_data_sync_logs/') && key === row.result_json_document
      && row.signed ? legacyResults(value) : JSON.stringify(value);
  };
  return {
    id: numericId(row.id),
    user_id: userId,
    taiko_id: row.taiko_id,
    status: row.status,
    target_ids_json: await json(row.target_ids_json_document),
    result_json: await json(row.result_json_document),
    original_bytes: Number(row.original_bytes),
    compressed_bytes: Number(row.compressed_bytes),
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

export const lastSyncLog = (userId: number) => transaction('product', (sql, run) => load(sql, run, userId));

async function record(sql: Tx, run: string, result: SyncOutcome, userId: number, taikoId: string) {
  const ids = await writeDocument(sql, 'product', run, result.targetIds);
  const outcomes = await writeDocument(sql, 'product', run, result.results);
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${run + '/logs'},0))`;
  const [row] = await sql`INSERT INTO product.web_data_sync_logs
    (run_id,partition_key,id,user_id,taiko_id,status,target_ids_json_document,result_json_document,
      original_bytes,compressed_bytes,created_at,updated_at)
    SELECT ${run},'runtime',coalesce(max(id),0)+1,${numericId(userId)},${taikoId},${result.status},${ids},
      ${outcomes},${result.originalBytes},${result.compressedBytes},now(),now()
    FROM product.web_data_sync_logs WHERE run_id=${run} RETURNING id`;
  const log = await load(sql, run, userId, numericId(row.id));
  if (!log) throw unknownSync();
  return log;
}

export function insertLog(result: SyncOutcome & { userId: number; taikoId: string }) {
  return transaction('product', (sql, run) => record(sql, run, result, result.userId, result.taikoId));
}

/** A committed empty receipt is required by score.authorized_sync before Bot can acquire.
 * Unknown effects remain blocked across process restarts until reconciled. */
async function reserve(request: SyncWorkerRequest, cooldownMs: number) {
  const { requestId, requestHash, userId, binding } = request;
  return transaction('product', async (sql, run) => {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${run + '/sync/' + userId},0))`;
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
    // Read previously committed receipts even when real acquisition is disabled.
    // Refuse before creating a pending operation that cannot be dispatched.
    if (process.env.TAIKO_DA2_MODE && !process.env.TAIKO_DA2_WRITE_TRIAL)
      throw createError({statusCode:503,statusMessage:'同步服务暂不可用'});
    const [pending] = await sql`SELECT FROM product.web_data_sync_receipts
      WHERE run_id=${run} AND user_id=${userId} AND log_id IS NULL LIMIT 1`;
    if (pending) throw unknownSync();
    const last = await load(sql, run, userId);
    if (last) {
      const until = Date.parse(last.created_at) + cooldownMs;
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

export async function syncOnce(request: SyncWorkerRequest, cooldownMs: number) {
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
    const result = await invokeWorker(request);
    return await transaction('product', async (sql, run) => {
      const log = await record(sql, run, result, request.userId, request.binding.taiko_id);
      const saved =
        await sql`UPDATE product.web_data_sync_receipts SET log_id=${log.id},log_hash=${logHash(log)}
        WHERE run_id=${run} AND request_id=${request.requestId} AND request_hash=${request.requestHash}
          AND user_id=${request.userId} AND taiko_id=${request.binding.taiko_id} AND log_id IS NULL`;
      if (saved.count !== 1) throw unknownSync();
      return log;
    });
  } finally {
    leavePrivateWorker();
  }
}
