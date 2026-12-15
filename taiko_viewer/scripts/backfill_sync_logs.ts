// Offline, once per imported run after sync_logs.sql. Run with the Viewer role.
// The default checks every receipt without writes. --apply updates only old logs.
import { closePostgres, transaction } from '../server/infrastructure/da2/connection.ts';
import { readDocument } from '../server/infrastructure/da2/document.ts';
import { canonical, logHash, logRow } from '../server/infrastructure/da2/sync-log.ts';

const fields = [
  'targetId', 'label', 'ok', 'statusCode', 'message', 'receivedBytes', 'decompressedBytes', 'songCount',
];

// Only signed rows from the sealed core import used this field order.
// Runtime documents were signed in the order returned by readDocument.
function originalResults(rows: unknown[], imported: boolean) {
  if (!imported) return JSON.stringify(rows);
  return JSON.stringify(rows.map((row) => {
    if (!row || typeof row !== 'object' || Object.keys(row).length !== fields.length ||
        !fields.every((field) => Object.hasOwn(row, field))) throw Error('Unexpected imported result');
    return Object.fromEntries(fields.map((field) => [field, (row as Record<string, unknown>)[field]]));
  }));
}

const apply = process.argv[2] === '--apply';
try {
  const counts = await transaction('product', async (sql, run) => {
    const logs = await sql`SELECT l.*, r.log_hash FROM product.web_data_sync_logs l
      LEFT JOIN product.web_data_sync_receipts r ON
        (r.run_id,r.user_id,r.taiko_id,r.log_id)=(l.run_id,l.user_id,l.taiko_id,l.id)
      WHERE l.run_id=${run} ORDER BY l.id`;
    let converted = 0, signed = 0, ordered = 0;
    for (const log of logs) {
      let row = log;
      if (log.target_ids == null) {
        const targets = await readDocument(sql, 'product', run, log.partition_key, log.target_ids_json_document);
        const results = await readDocument(sql, 'product', run, log.partition_key, log.result_json_document);
        if (!Array.isArray(targets) || !Array.isArray(results) || canonical(targets) !== JSON.stringify(targets)) {
          throw Error('Unexpected synchronization log');
        }
        const original = log.log_hash && originalResults(results, log.partition_key.startsWith('core/'));
        const wire = original && original !== canonical(results) ? original : null;
        row = { ...log, target_ids: targets, results, signed_results: wire };
        if (log.log_hash && logHash(logRow(row)) !== log.log_hash) throw Error('Invalid original receipt');
        if (apply) {
          const [saved] = await sql`UPDATE product.web_data_sync_logs SET
              target_ids=${sql.json(targets)}, results=${sql.json(results)}, signed_results=${wire},
              target_ids_json_document=NULL, result_json_document=NULL
            WHERE run_id=${run} AND id=${log.id} AND partition_key=${log.partition_key}
              AND target_ids_json_document=${log.target_ids_json_document}
              AND result_json_document=${log.result_json_document} RETURNING *`;
          if (!saved || canonical(saved.target_ids) !== canonical(targets) ||
              canonical(saved.results) !== canonical(results)) throw Error('Synchronization log changed');
          row = saved;
        }
        converted++;
      }
      if (row.signed_results != null) ordered++;
      if (log.log_hash) {
        if (logHash(logRow(row)) !== log.log_hash) throw Error('Receipt hash mismatch');
        signed++;
      }
    }
    return { apply, logs: logs.length, signed, ordered, [apply ? 'converted' : 'pending']: converted };
  });
  console.log(JSON.stringify(counts));
} finally {
  await closePostgres();
}
