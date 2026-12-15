export type ScoreTokenStatus = {
  taikoId: string; exists: boolean; tokenMask: string | null;
  lastUsedAt: string | null; createdAt: string | null; updatedAt: string | null;
};
export type ScoreTokenResult = { token: string | null; revoked: boolean; status: ScoreTokenStatus };
