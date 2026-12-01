import { requireAccountUser } from '~/server/utils/account';
import { getRecommendationPortfolio } from '~/server/services/recommendation-portfolio';
import { portfolioHandler } from '~/server/services/recommendation-portfolio/http';

export default portfolioHandler({ requireUser: requireAccountUser, read: getRecommendationPortfolio }, true);
