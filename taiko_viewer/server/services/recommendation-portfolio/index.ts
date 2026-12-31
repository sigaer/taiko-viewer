import type { Presentation } from '../../internal/account/presentation.ts';
import { getCurrentBindingRow } from '../../internal/account/shared';
import { withDomainScoreRead, scorePublication } from '../taiko-domain/publication.ts';
import { getSongCatalog } from '../content/songs';
import type { BindingIdentity } from '../../internal/account/binding-identity.ts';
import { createPortfolioReader, createPortfolioService } from './service.ts';
import { readBotPortfolio } from './provider.ts';

const dependencies = {
  binding: getCurrentBindingRow,
  withScores: withDomainScoreRead,
  publication: scorePublication,
  catalog: getSongCatalog,
  provider: readBotPortfolio
};

export const getRecommendationPortfolio = createPortfolioService(dependencies);

export function readPortfolioGoalAction(userId: number, action: { batchId: string; actionId: string }, lockedBinding?: BindingIdentity, preferences?: Presentation) {
  // mutateGoal already holds the owner and current binding rows. Do not acquire another SQL connection under that lock.
  const reader = createPortfolioReader(lockedBinding ? { ...dependencies, binding: async () => lockedBinding } : dependencies);
  return reader(userId, action, preferences);
}
