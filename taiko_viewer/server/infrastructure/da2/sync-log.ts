import { createHash } from 'node:crypto';
import type { SyncLogRow } from '../../internal/account/shared.ts';
import { numericId } from './connection.ts';

export function logHash(log: SyncLogRow) {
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

// JSONB preserves array order, but object key order is not part of its contract.
export function canonical(value: unknown) {
  return JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(k => [k, item[k]]))
      : item);
}

export function logRow(row: Record<string, any>): SyncLogRow {
  if (!Array.isArray(row.target_ids) || !Array.isArray(row.results)) {
    throw Error('Expected JSONB synchronization log arrays');
  }
  return {
    id: numericId(row.id), user_id: numericId(row.user_id), taiko_id: row.taiko_id,
    status: row.status, target_ids_json: canonical(row.target_ids),
    // Imported receipts may have signed the result in a different key order.
    result_json: row.signed_results ?? canonical(row.results),
    original_bytes: Number(row.original_bytes), compressed_bytes: Number(row.compressed_bytes),
    created_at: row.created_at.toISOString(), updated_at: row.updated_at.toISOString(),
  };
}
