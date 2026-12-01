import { getAccountDb } from '../../utils/account-db';
import { getCurrentBindingRow } from '../../internal/account/shared';
import { captureBindingIdentity, assertBindingIdentity } from '../../internal/account/binding-identity.ts';
import { withDomainScoreRead } from '../taiko-domain/publication.ts';
import { getRecommendationPortfolio } from '../recommendation-portfolio';
import { listSavedBatches } from './store.ts';
import { readObservation } from './publication.ts';
import { createFeedbackRequest } from './service.ts';

export const feedbackRequest = createFeedbackRequest({
  db: getAccountDb,
  binding: getCurrentBindingRow,
  withScores: withDomainScoreRead,
  portfolio: getRecommendationPortfolio,
  observation: readObservation
});

export async function savedBatches(user: number) {
  const row = await getCurrentBindingRow(user);
  if (!row) return [];
  const binding = captureBindingIdentity(row);
  const results = await listSavedBatches(getAccountDb(), user, binding);
  assertBindingIdentity(binding, await getCurrentBindingRow(user));
  return results;
}
