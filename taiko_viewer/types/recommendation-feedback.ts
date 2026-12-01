import type { PortfolioDetail } from './recommendation-portfolio.ts';

export const RATINGS = ['PENDING', 'ACCEPT', 'ADJUST', 'REJECT'] as const;
export const ATTEMPTS = ['UNREPORTED', 'TRIED', 'NOT_TRIED'] as const;
export const REASONS = [
  'TARGET_TOO_HIGH',
  'TARGET_TOO_LOW',
  'WRONG_DIFFICULTY',
  'ALREADY_ACHIEVED',
  'NOT_RELEVANT',
  'EVIDENCE_INSUFFICIENT',
  'NOT_INTERESTED',
  'OTHER'
] as const;
export const AXES = ['stamina', 'speed', 'burst', 'accuracy_power', 'rhythm', 'complex'] as const;
export type Axis = (typeof AXES)[number];
export type Ability = { revision: string; samples: number; values: Record<Axis, number> };
export type FeedbackState = {
  revision: number;
  feedbackStatus: (typeof RATINGS)[number];
  reasonCodes: (typeof REASONS)[number][];
  attemptStatus: (typeof ATTEMPTS)[number];
  triedAt: string | null;
  trainingCompleted: boolean | null;
  updatedAt: string;
};
export type FrozenFeedback = {
  detail: PortfolioDetail;
  actionDigest: string;
  sourceSequence: number;
  viewerCatalogRevision: string;
  scoreCatalogRevision: string;
  source: string | null;
  baselineAt: string | null;
  generatedAt: string;
  ability: Ability | null;
};
export type SavedFeedback = FeedbackState & { feedbackId: string; createdAt: string; frozen: FrozenFeedback };
export type FeedbackCommand = { revision: number; idempotencyKey: string; context: string } & (
  | {
      kind: 'feedback';
      feedbackStatus: FeedbackState['feedbackStatus'];
      reasonCodes: FeedbackState['reasonCodes'];
    }
  | { kind: 'attempt'; attemptStatus: FeedbackState['attemptStatus']; trainingCompleted: boolean | null }
);
