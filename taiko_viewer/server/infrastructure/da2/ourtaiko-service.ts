import { createHash, timingSafeEqual } from "node:crypto";
import { transaction, type Tx } from "./connection.ts";
import { RatingError, type ServiceProof } from "../../services/ourtaiko-rating/contract.ts";

const digest = (input: string) => createHash("sha256").update(input).digest();

export async function verifyService(sql: Tx, run: string, proof: ServiceProof) {
  const [row] = await sql`SELECT key_hash, enabled, can_read_rating FROM identity.ourtaiko_rating_service
    WHERE run_id=${run} AND service_id=${proof.id}`;
  if (!timingSafeEqual(proof.hash, row?.key_hash ?? new Uint8Array(32)) || !row?.enabled)
    throw new RatingError("SERVICE_UNAUTHORIZED");
  if (!row.can_read_rating) throw new RatingError("SERVICE_FORBIDDEN");
}

export async function authenticate(id?: string, key?: string): Promise<ServiceProof> {
  if (!id || !/^ot_[0-9a-f]{32}$/.test(id) || !key || !/^[A-Za-z0-9_-]{43}$/.test(key))
    throw new RatingError("SERVICE_UNAUTHORIZED");
  const proof = { id, hash: Uint8Array.from(digest(key)) };
  await transaction("identity", (sql, run) => verifyService(sql, run, proof));
  return proof;
}

// Serialize admission only, never hold the quota lock while reading scores.
// The ten-minute window spans Viewer processes, restarts and credential rotation.
export async function admit(proof: ServiceProof, subject: string) {
  const hash = digest(subject).toString("hex");
  return transaction("identity", async (sql, run) => {
    await sql`SET LOCAL lock_timeout = '1500ms'`;
    await sql`SELECT pg_advisory_xact_lock(hashtextextended('ourtaiko-rating:' || ${run}::text,0))`;
    const [row] = await sql`WITH expired AS (
      DELETE FROM identity.ourtaiko_rating_request
      WHERE run_id=${run} AND requested_at <= statement_timestamp() - interval '10 minutes'
    ), limits AS (
      SELECT GREATEST(
        CASE WHEN count(*) FILTER (WHERE service_id=${proof.id}) >= 600
          THEN min(requested_at) FILTER (WHERE service_id=${proof.id}) END,
        CASE WHEN count(*) FILTER (WHERE subject_hash=${hash}) >= 10
          THEN min(requested_at) FILTER (WHERE subject_hash=${hash}) END
      ) AS oldest FROM identity.ourtaiko_rating_request
      WHERE run_id=${run} AND requested_at > statement_timestamp() - interval '10 minutes'
    ), admitted AS (
      INSERT INTO identity.ourtaiko_rating_request(run_id, service_id, subject_hash, requested_at)
      SELECT ${run}, ${proof.id}, ${hash}, statement_timestamp() FROM limits WHERE oldest IS NULL
    )
    SELECT ceil(extract(epoch FROM oldest + interval '10 minutes' - statement_timestamp()))::int AS delay
      FROM limits`;
    return row.delay ?? 0;
  });
}
