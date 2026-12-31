import { createHash, randomUUID } from "node:crypto";
import { createError } from "h3";
import { transaction, type Tx } from "./connection.ts";
import { lockSession } from "./identity.ts";
import { verifyService } from "./ourtaiko-service.ts";
import { RatingError, type ServiceProof, type RatingAccess, type LinkProvider } from "../../services/ourtaiko-rating/contract.ts";

const digest = (input: string) => createHash("sha256").update(input).digest("hex");

// A login identity alone does not prove that OurTaiko confirmed the pair.
// Consent follows that pair across player switches, never a replacement link.
async function findLink(sql: Tx, run: string, provider: LinkProvider, by: { owner: string } | { subject: string }) {
  const [row] = await sql`SELECT i.id::text, i.user_id::text, i.remote_link_operation_id, i.status,
      i.remote_link_status, convert_from(i.subject,'UTF8') AS subject, last_attempt.service_id,
      c.link_hash, c.enabled, c.revision
    FROM identity.web_external_identities i
    JOIN identity.web_user_accounts a ON a.run_id=i.run_id AND a.id=i.user_id
    LEFT JOIN identity.ourtaiko_rating_consent c ON c.run_id=i.run_id AND c.identity_id=i.id
    LEFT JOIN LATERAL (
      SELECT service_id FROM identity.web_oidc_remote_link_attempts
      WHERE run_id=i.run_id AND operation_id=i.remote_link_operation_id
      ORDER BY created_at DESC,attempt_id DESC LIMIT 1
    ) last_attempt ON true
    WHERE i.run_id=${run} AND i.provider_id='ourtaiko' AND i.issuer=convert_to(${provider.issuer},'UTF8')
      AND ${"owner" in by ? sql`i.user_id=${by.owner}` : sql`i.subject=convert_to(${by.subject},'UTF8')`}`;
  if (!row) return null;
  const hash = digest(JSON.stringify(["ourtaiko-rating-v1", provider.issuer, provider.clientId,
    row.id, row.user_id, row.subject, row.remote_link_operation_id]));
  return {
    id: row.id as string, owner: row.user_id as string, hash,
    linked: provider.remoteLinkEnabled && row.status === "active" && row.remote_link_status === "linked"
      && /^[a-f0-9]{32}$/.test(row.subject) && (!row.service_id || row.service_id === provider.clientId),
    enabled: row.enabled === true && row.link_hash === hash,
    revision: row.revision as string | null,
  };
}

export function ratingAccess(provider: LinkProvider, proof: ServiceProof, subject: string): Promise<RatingAccess> {
  return transaction("identity", async (sql, run) => {
    await verifyService(sql, run, proof);
    const link = await findLink(sql, run, provider, { subject });
    if (!link?.linked) throw new RatingError("NOT_FOUND");
    if (!link.enabled) throw new RatingError("CONSENT_REQUIRED");
    // Use only the current binding, judged as the profile page does. Bindings migrated from a QQ account have no
    // verified_title and are accepted here; developer grants still require it. Never substitute another owned player.
    const rows = await sql`SELECT b.id::text, b.source, b.taiko_id
      FROM identity.web_taiko_bindings b
      WHERE b.run_id=${run} AND b.user_id=${link.owner} AND b.is_current=1
        AND NOT EXISTS (SELECT FROM identity.web_taiko_binding_revocations r
          WHERE r.run_id=b.run_id AND r.binding_id=b.id)
        AND ((b.source IN ('wahlap','hiroba')
          AND b.manual_account_id IS NULL AND b.taiko_id ~ '^[0-9]{1,25}$'
          AND NOT EXISTS (SELECT FROM identity.taiko_manual_accounts m WHERE m.run_id=b.run_id AND m.taiko_id=b.taiko_id))
        OR (b.source='manual' AND b.manual_account_id=b.taiko_id AND EXISTS
          (SELECT FROM identity.taiko_manual_accounts m WHERE m.run_id=b.run_id AND m.taiko_id=b.taiko_id)))
      LIMIT 2`;
    if (!rows.length) throw new RatingError("PLAYER_NOT_BOUND");
    if (rows.length !== 1) throw new RatingError("UNAVAILABLE");
    const [current] = rows;
    return {
      revision: link.revision!, binding: current.id, taikoId: current.taiko_id,
      source: current.source === "manual" ? "manual" : "sync",
    };
  });
}

export type ConsentChange = { enabled: boolean; revision: string };

export function ratingConsent(provider: LinkProvider, token: string, change?: ConsentChange) {
  return transaction("identity", async (sql, run) => {
    const session = digest(token);
    if (change) await lockSession(sql, session);
    const [user] = await sql`SELECT user_id::text FROM identity.live_session
      WHERE run_id=${run} AND session_hash=${session}`;
    if (!user) throw createError({ statusCode: 401, statusMessage: "Session required" });
    if (change) await sql`SELECT pg_advisory_xact_lock(hashtextextended('ourtaiko-consent:' || ${user.user_id}::text,0))`;
    const link = await findLink(sql, run, provider, { owner: user.user_id });
    const state = () => ({
      linked: link?.linked ?? false,
      enabled: link?.enabled ?? false,
      revision: digest(JSON.stringify([session, link?.hash, link?.revision])),
    });
    if (!change) return state();
    if (!link || (change.enabled && !link.linked) || state().revision !== change.revision)
      throw createError({ statusCode: 409, statusMessage: "Refresh consent" });
    const revision = randomUUID();
    await sql`INSERT INTO identity.ourtaiko_rating_consent(run_id,identity_id,link_hash,revision,enabled)
      VALUES (${run},${link.id},${link.hash},${revision},${change.enabled})
      ON CONFLICT (run_id,identity_id) DO UPDATE SET link_hash=excluded.link_hash,
        revision=excluded.revision, enabled=excluded.enabled, updated_at=now()`;
    link.enabled = change.enabled;
    link.revision = revision;
    return state();
  });
}
