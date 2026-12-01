import type { PortfolioCard } from '../types/recommendation-portfolio.ts';

/** Abbreviate copy only; the stable target remains the provider's exact integer. */
export function portfolioShortGoal(card: PortfolioCard, stable: (target: string) => string, locale = 'zh-CN') {
  if (card.module === 'pb' && card.target !== null) return stable(card.target.toLocaleString(locale));
  if (card.module === 'specialist') return card.goal.replace(/^练习/, '');
  return card.goal;
}
