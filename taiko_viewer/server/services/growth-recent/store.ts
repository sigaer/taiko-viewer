export const GROWTH_RECENT_ALGORITHM_VERSION = "recent-observation-v1";

export type RecentCursor = {
  userId: number;
  bindingId: number;
  token: string;
  observationRevision: string;
  observedAt: string;
  algorithmVersion: string;
};
