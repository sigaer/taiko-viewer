import type { GoalBaseline, PlayerGoal } from '../types/player-goal.ts';
import type { PortfolioDetail } from '../types/recommendation-portfolio.ts';
import { goalTarget } from './playerGoal.ts';

type GoalRule = Pick<PlayerGoal, 'goalType' | 'targetData'>;
type GoalIntent = Pick<PlayerGoal, 'songId' | 'difficultyType' | 'goalType' | 'sourceMode' | 'portfolio'>;

export function sameGoalIntent(active: GoalIntent, next: GoalIntent) {
  if (active.songId !== next.songId || active.difficultyType !== next.difficultyType || active.goalType !== next.goalType) return false;
  if (active.sourceMode !== 'recommended' && next.sourceMode !== 'recommended') return true;
  return active.sourceMode === next.sourceMode && !!active.portfolio && !!next.portfolio
    && active.portfolio.batchId === next.portfolio.batchId && active.portfolio.actionId === next.portfolio.actionId;
}

export function canAdoptFrozenGoal(rule: GoalRule | null, baseline: GoalBaseline, custom: readonly string[]) {
  if (!rule) return false;
  if (rule.goalType === 'practice') return true;
  if (!baseline.provenance) return false;
  if (!baseline.recordPresent) return baseline.sourceCompleteness === 'complete';
  if (!custom.includes(rule.goalType)) return false;
  if (rule.targetData.comparison !== 'at-least') return true;
  const before = rule.goalType === 'score-pb' ? baseline.highScore : baseline.bestScoreRank;
  return before != null && rule.targetData.value != null && before < rule.targetData.value;
}

export function frozenGoalRule({ card, lifecycle, evidenceDetails }: PortfolioDetail): GoalRule | null {
  const { field, threshold } = lifecycle;
  if (card.module === 'specialist' && card.kind.startsWith('train_') && !field && threshold == null) {
    return { goalType: 'practice', targetData: { comparison: 'manual', field: 'practice' } };
  }
  if (typeof threshold !== 'number' || !Number.isSafeInteger(threshold) || threshold <= 0) return null;
  if (card.module === 'pb' && field === 'high_score' && threshold === card.target) {
    return { goalType: 'score-pb', targetData: { comparison: 'at-least', field: 'highScore', value: threshold } };
  }
  if (card.module === 'flag' && field === 'best_score_rank' && threshold <= 8 && threshold === evidenceDetails.targetRank) {
    return { goalType: 'rank-upgrade', targetData: { comparison: 'at-least', field: 'bestScoreRank', value: threshold } };
  }
  if (card.module === 'crown' && threshold === 1) {
    const crowns = { clear: 'clear', full_combo: 'fc', dondaful_combo: 'df' } as const;
    for (const [kind, type] of Object.entries(crowns)) {
      if (card.kind === kind && field === kind + '_cnt') return { goalType: type, targetData: goalTarget(type) };
    }
  }
  return null;
}
