import { getCurrentBindingRow } from '../../internal/account/shared';
import { withDomainScoreRead, scorePublication } from '../taiko-domain/publication.ts';
import { getSongCatalog } from '../content';
import { createPortfolioService } from './service.ts';
import { readBotPortfolio } from './provider.ts';

export const getRecommendationPortfolio = createPortfolioService({
  binding: getCurrentBindingRow,
  withScores: withDomainScoreRead,
  publication: scorePublication,
  catalog: getSongCatalog,
  provider: readBotPortfolio
});
