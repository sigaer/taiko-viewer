import { transaction } from './connection.ts';

export function ratingInputs() {
  return transaction('catalog', async (sql, run) => {
    const [model] =
      await sql`SELECT model,artifact_hash,calibration_hash FROM catalog.rating_model WHERE run_id=${run}`;
    const rows = await sql`SELECT name,value FROM catalog.rating_parameter WHERE run_id=${run} ORDER BY name`;
    if (!model || rows.length !== 13) throw Error('Incomplete rating revision');
    return {
      model: String(model.model),
      artifact: String(model.artifact_hash),
      digest: String(model.calibration_hash),
      values: Object.fromEntries(rows.map((row) => [row.name, Number(row.value)])),
    };
  });
}
