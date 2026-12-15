/** Compatibility re-export; read protocol is owned by the domain Contract. */
export const SCORE_READ_VERSION = "1.0" as const;
export type { LegacyScoreRecord, LegacyScorePayload, DomainScoreSnapshot, ScoreReadPort } from "@sakura-taiko/contract/score-read";

// Matches center external IDs and Viewer manual IDs; never accepts paths.
export function assertScoreIdentity(taikoId: string): void {
  if (typeof taikoId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(taikoId)) {
    throw new Error("Invalid score identity");
  }
}
