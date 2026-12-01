import type { Pool } from 'mysql2/promise';
import {
  captureBindingIdentity,
  assertBindingIdentity,
  type BindingIdentity
} from '../../internal/account/binding-identity.ts';
import { portfolioFailure } from '../recommendation-portfolio/catalog.ts';
import type { PortfolioSnapshot, PortfolioDetail } from '../../../types/recommendation-portfolio.ts';
import type { FeedbackCommand, SavedFeedback } from '../../../types/recommendation-feedback.ts';
import { digest, ownerContext, savedActions, writeFeedback } from './store.ts';
import { count } from './ability.ts';
import { conflict } from './command.ts';
import { observe, type Observation } from './outcome.ts';
import { researchReview } from './review.ts';

const present = ({ frozen, ...state }: SavedFeedback) => ({
  version: 1,
  ...state,
  batchId: frozen.detail.batchId,
  card: frozen.detail.card,
  sourcePublicationId: frozen.detail.sourcePublicationId,
  sourceSequence: frozen.sourceSequence,
  fingerprint: frozen.detail.fingerprint,
  evidenceRevision: frozen.detail.evidenceRevision,
  actionDigest: frozen.actionDigest
});

type Dependencies = {
  db: () => Pool;
  binding: (user: number) => Promise<BindingIdentity | null>;
  withScores: <T>(identity: string, task: () => Promise<T>) => Promise<T>;
  portfolio: (
    user: number,
    action?: { batchId: string; actionId: string }
  ) => Promise<PortfolioSnapshot | PortfolioDetail>;
  observation: (binding: BindingIdentity, specialist: boolean) => Promise<Observation | null>;
};
export function createFeedbackRequest(deps: Dependencies) {
  return async function feedbackRequest(
    user: number,
    batch: string,
    kind: 'feedback' | 'review' | 'attempt',
    action?: string,
    cmd?: FeedbackCommand
  ) {
    const row = await deps.binding(user);
    if (!row) throw portfolioFailure(400, 'BINDING_REQUIRED', 'unbound');
    const binding = captureBindingIdentity(row),
      context = ownerContext(user, binding),
      db = deps.db();
    if (cmd && context !== cmd.context) throw conflict();
    const rows = await savedActions(db, user, binding, batch, action);
    const check = async () => assertBindingIdentity(binding, await deps.binding(user));
    if (cmd && action) {
      const save = async (frozen?: SavedFeedback['frozen']) =>
        present(await writeFeedback(db, user, binding, batch, action, cmd, frozen));
      if (rows.length) return save();
      if (cmd.revision !== 0) throw conflict();
      return deps.withScores(binding.taiko_id, async () => {
        const snapshot = (await deps.portfolio(user)) as PortfolioSnapshot;
        if (snapshot.profileId !== String(binding.id) || snapshot.batchId !== batch)
          throw portfolioFailure(404, 'ACTION_NOT_VISIBLE', 'changed');
        const card = Object.values(snapshot.modules)
          .flat()
          .find((card) => card.actionId === action);
        if (!card) throw portfolioFailure(404, 'ACTION_NOT_VISIBLE', 'changed');
        const pub = await deps.observation(binding, card.module === 'specialist');
        const detail = (await deps.portfolio(user, { batchId: batch, actionId: action })) as PortfolioDetail;
        if (
          detail.sourcePublicationId !== snapshot.sourcePublicationId ||
          detail.fingerprint !== snapshot.fingerprint ||
          detail.evidenceRevision.catalogRevision !== snapshot.catalogRevision ||
          detail.evidenceRevision.cohortRevision !== snapshot.cohortRevision
        )
          throw conflict();
        if (
          !pub ||
          pub.id !== snapshot.sourcePublicationId ||
          pub.sequence !== snapshot.sourceSequence ||
          pub.catalogRevision !== snapshot.viewerCatalogRevision
        )
          throw conflict();
        const baseline = pub.records.get(card.chartId);
        const comparable =
          card.module === 'specialist' ||
          (baseline && (card.currentScore === null || count(baseline.high_score) === card.currentScore));
        return save({
          detail,
          sourceSequence: pub.sequence,
          viewerCatalogRevision: pub.catalogRevision,
          scoreCatalogRevision: pub.scoreCatalogRevision,
          actionDigest: digest(detail),
          source: pub.source,
          baselineAt: comparable ? pub.observedAt : null,
          generatedAt: snapshot.generatedAt,
          ability: pub.ability
        });
      });
    }
    if (kind === 'review') {
      const publication = rows.length
        ? await deps.withScores(binding.taiko_id, () =>
            deps.observation(
              binding,
              rows.some((r) => r.frozen.detail.card.module === 'specialist')
            )
          )
        : null;
      const reviewed = rows.map((saved) => ({ saved, outcome: observe(saved, publication) }));
      await check();
      return {
        version: 1,
        context,
        actions: reviewed.map(({ saved, outcome }) => ({ ...present(saved), outcome })),
        research: researchReview(reviewed, new Date().toISOString())
      };
    }
    await check();
    return { version: 1, context, actions: rows.map(present) };
  };
}
