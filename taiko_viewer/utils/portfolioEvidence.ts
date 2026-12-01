import type { PortfolioDetail } from '../types/recommendation-portfolio.ts';

/** Labels follow the module-specific closed transport schema. */
const evidenceKeys = {
  pb: ['readiness', 'stableSource', 'scoreCeiling', 'referenceRollIPS'],
  flag: ['observedRank', 'targetRank', 'band', 'overallLoad', 'readiness', 'rollSpeedIPS'],
  specialist: ['dimension', 'stage', 'trainingMode', 'load', 'demand', 'actual'],
  crown: ['gap', 'index']
};
export function portfolioEvidenceRows(detail: PortfolioDetail) {
  return evidenceKeys[detail.card.module].map(key => ({ key, value: detail.evidenceDetails[key] ?? null }));
}

export function portfolioFactGroups(detail: PortfolioDetail) {
  const groups = new Map<string, { key: string; fact: PortfolioDetail['facts'][string] }[]>();
  for (const [key, fact] of Object.entries(detail.facts)) {
    const rows = groups.get(fact.source) ?? [];
    rows.push({ key, fact });
    groups.set(fact.source, rows);
  }
  return [...groups].map(([source, rows]) => ({ source, rows }));
}
