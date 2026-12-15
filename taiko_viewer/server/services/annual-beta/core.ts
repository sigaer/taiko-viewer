import type {beta} from '../../infrastructure/da2/beta.ts';
import { createHash, randomBytes, randomUUID } from "node:crypto";

export const BETA_FEATURE = "annual_first_run_beta";
export const hashBetaToken = (value: string) => createHash("sha256").update(value).digest("hex");
export const newBetaToken = () => randomBytes(32).toString("base64url");
const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export class BetaError extends Error {
  constructor(public code: string, public status = 400) { super(code); }
}
export const normalizeInvite = (input: unknown) => {
  const value = String(input || "").trim().toUpperCase().replace(/-/g, "");
  // Keep previously issued long codes valid; new codes omit I/O/0/1 for typing.
  if (!/^(?:[A-HJ-NP-Z2-9]{8}|[0-9A-F]{32})$/.test(value)) throw new BetaError("invalid_invite");
  return value;
};
export const checkInvite = (row: any) => {
  if (!row) throw new BetaError("invalid_invite");
  if (row.disabled_at) throw new BetaError("disabled_invite");
  if (new Date(row.expires_at).getTime() <= Date.now()) throw new BetaError("expired_invite");
  if (row.used_count >= 1 || row.used_count >= row.max_uses) throw new BetaError("used_invite", 409);
};
export const createBetaInvite = async (db: typeof beta, cohort: string, expiresAt: Date, source = "other") => {
  if (!["wave1", "wave2"].includes(cohort) || !["qq", "friend", "community", "other"].includes(source)
    || !Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) throw new BetaError("invalid_invite_options");
  for (let attempt = 0; attempt < 5; attempt++) {
    // 32 symbols divide 256 exactly: eight independent bytes give 40 random bits
    // without modulo bias. The DB unique hash rejects any collision.
    const code = Array.from(randomBytes(8), byte => INVITE_ALPHABET[byte & 31]).join("");
    const id = randomUUID();
    try {
      await db.create(id,hashBetaToken(code),cohort,source,expiresAt);
      return { id, code, cohort, expires_at: expiresAt.toISOString() };
    } catch (error: any) {
      if (error.code !== "ER_DUP_ENTRY" && error.code !== "23505") throw error;
    }
  }
  throw new BetaError("invite_generation_failed", 503);
};
// Validation never reserves or consumes a use. Pending is browser-session bound.
export const validateBetaInvite = async (db: typeof beta, input: unknown, sessionId: string) => {
  const code = normalizeInvite(input);
  return db.validate(code,sessionId);
};
export const redeemBetaInvite = async (db: typeof beta, token: string, sessionId: string, userId: number) => {
  return db.redeem(token,sessionId,userId);
};
