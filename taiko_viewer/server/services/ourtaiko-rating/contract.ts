export const ratingModel = "v2" as const;
export type TournamentRating = {
  rating: number | null;
  sampleCount: number;
  scoresUpdatedAt: string | null;
};

export const statuses = {
  REQUEST_INVALID: 400,
  SERVICE_UNAUTHORIZED: 401,
  SERVICE_FORBIDDEN: 403,
  ORIGIN_INVALID: 403,
  CONSENT_REQUIRED: 403,
  NOT_FOUND: 404,
  PLAYER_NOT_BOUND: 409,
  RATE_LIMITED: 429,
  UNAVAILABLE: 503,
} as const;

export class RatingError extends Error {
  readonly code: keyof typeof statuses;
  readonly retryAfter?: number;

  constructor(code: keyof typeof statuses, retryAfter?: number) {
    super(code);
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export type ServiceProof = { id: string; hash: Uint8Array };
export type RatingAccess = {
  revision: string;
  binding: string;
  taikoId: string;
  source: "manual" | "sync";
};
export type LinkProvider = { issuer: string; clientId: string; remoteLinkEnabled: boolean };
