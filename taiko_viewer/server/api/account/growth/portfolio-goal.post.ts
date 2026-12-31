import { viewerPreferences } from '~/server/internal/account/presentation';
import { requireAccountUser } from '~/server/utils/account';
import { savePortfolioGoal } from '~/server/services/goals/portfolio';

export default defineEventHandler(async event => {
  setHeader(event, 'Cache-Control', 'private, no-store');
  setHeader(event, 'Vary', 'Cookie');
  const user = await requireAccountUser(event);
  return savePortfolioGoal(user.id, await readBody(event), viewerPreferences(event));
});
