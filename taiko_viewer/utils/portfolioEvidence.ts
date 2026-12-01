import type { PortfolioDetail } from '../types/recommendation-portfolio.ts';

/** UI labels for the transferred scalar allowlist, never arbitrary object rendering. */
export function portfolioEvidenceRows(detail: PortfolioDetail) {
  const keys: Record<string, string[]> = {
    pb: ['scoreCeiling', 'referenceRollIPS', 'stableSource', 'readiness'],
    flag: ['observedRank', 'targetRank', 'scoreline', 'rollSpeedIPS', 'band', 'scoreGap', 'overallLoad', 'readiness'],
    specialist: ['dimension', 'stage', 'trainingMode', 'load', 'referenceLoad', 'demand', 'actual', 'readiness'],
    crown: ['kind', 'gap', 'index', 'readiness']
  };
  return (keys[detail.card.module] || []).filter(key => detail.evidenceDetails[key] !== undefined)
    .map(key => ({ key, value: detail.evidenceDetails[key] }));
}
