/** Viewer presentation model. Transport decoding belongs to the server boundary. */
export const PORTFOLIO_MODULES = ['pb', 'flag', 'specialist', 'crown'] as const;
export type PortfolioModule = typeof PORTFOLIO_MODULES[number];

export type BotPortfolioCard = {
  actionId: string;
  chartId: string;
  title: string;
  difficulty: string;
  stars: number;
  lines: string[];
  module: PortfolioModule;
  kind: string;
  status: string;
  goal: string;
  currentScore: number | null;
  target: number | null;
  scoreGap: number | null;
  challenge: number | null;
  trainingStage: string | null;
};
export type PortfolioCard = BotPortfolioCard & { songId: number; course: 1 | 2 | 3 | 4 | 5 };
export type PortfolioModules = Record<PortfolioModule, PortfolioCard[]>;
export type BotPortfolioSnapshot = {
  schemaVersion: 1; batchId: string; sourcePublicationId: string; sourceSequence: number;
  fingerprint: string; generatedAt: string; catalogRevision: string; cohortRevision: string;
  modules: Record<PortfolioModule, BotPortfolioCard[]>;
};
export type PortfolioSnapshot = Omit<BotPortfolioSnapshot, 'modules'> & {
  profileId: string; viewerCatalogRevision: string; modules: PortfolioModules;
};
export type PortfolioEvidence = Record<string, string | number | boolean>;
export type CohortReference = { players: number; ess: number; q25: number; q50: number; q75: number };
export type PublicFact =
  | { source: string; status: 'available'; value: number | boolean | string | CohortReference }
  | { source: string; status: 'missing' | 'insufficient_sample' | 'low_confidence' | 'not_applicable'; value: null };
export type BotPortfolioDetail = {
  sourcePublicationId: string; fingerprint: string; modelVersion: string | null;
  evidenceRevision: { format: 1; catalogRevision: string; cohortRevision: string };
  facts: Record<string, PublicFact>;
  schemaVersion: 2; batchId: string; card: BotPortfolioCard; reason: string; confidence: string;
  summary: string; evidenceDetails: PortfolioEvidence; lifecycle: PortfolioEvidence; weakDimensions: string[];
};
export type PortfolioDetail = Omit<BotPortfolioDetail, 'card'> & {
  profileId: string; sourcePublicationId: string; card: PortfolioCard;
};
export type PortfolioReadState = 'idle' | 'loading' | 'ready' | 'waiting' | 'missing' | 'changed' | 'unavailable' | 'unbound';
