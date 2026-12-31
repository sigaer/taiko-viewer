import type { Presentation } from '../../internal/account/presentation.ts';
import { captureBindingIdentity, assertBindingIdentity, type BindingIdentity } from '../../internal/account/binding-identity.ts';
import { PORTFOLIO_MODULES, type BotPortfolioCard, type PortfolioDetail, type PortfolioSnapshot } from '../../../types/recommendation-portfolio.ts';
import { decodeDetail, decodeSnapshot } from './contract.ts';
import { catalogCard, catalogModules, catalogView, portfolioFailure, type PortfolioCatalogSong } from './catalog.ts';
import { PortfolioProviderError } from './provider.ts';

type Publication = { identity: string; commitId: string; sequence: number } | null;
export type PortfolioDependencies = {
  binding: (userId: number) => Promise<BindingIdentity | null>;
  withScores: <T>(identity: string, task: () => Promise<T>) => Promise<T>;
  publication: (identity: string) => Publication;
  catalog: () => Promise<PortfolioCatalogSong[]>;
  provider: (identity: string, action?: { batchId: string; actionId: string }) => Promise<unknown>;
};
const signature = (card: BotPortfolioCard) => JSON.stringify([card.actionId, card.chartId, card.title, card.difficulty,
  card.stars, card.lines, card.module, card.kind, card.status, card.goal, card.currentScore, card.target,
  card.scoreGap, card.challenge, card.trainingStage]);

export function createPortfolioReader(deps: PortfolioDependencies) {
  return async (userId: number, action?: { batchId: string; actionId: string }, preferences?: Presentation) => {
    const binding = await deps.binding(userId);
    if (!binding) throw portfolioFailure(400, 'BINDING_REQUIRED', 'unbound');
    const expected = captureBindingIdentity(binding);
    const verifyBinding = async () => assertBindingIdentity(expected, await deps.binding(userId));
    try {
      return await deps.withScores(expected.taiko_id, async () => {
        await verifyBinding();
        const publication = deps.publication(expected.taiko_id);
        if (!publication || publication.identity !== expected.taiko_id) throw portfolioFailure(409, 'PUBLICATION_MISMATCH', 'waiting');
        const verifyPublication = (snapshot: ReturnType<typeof decodeSnapshot>) => {
          const current = deps.publication(expected.taiko_id);
          if (!current || current.identity !== expected.taiko_id || current.commitId !== publication.commitId ||
              current.sequence !== publication.sequence || snapshot.sourcePublicationId !== current.commitId || snapshot.sourceSequence !== current.sequence) {
            throw portfolioFailure(409, 'PUBLICATION_MISMATCH', 'waiting');
          }
        };
        const first = decodeSnapshot(await deps.provider(expected.taiko_id));
        verifyPublication(first);
        const catalog = catalogView(await deps.catalog(), expected.source, preferences?.region);
        const modules = catalogModules(first, catalog.songs, preferences?.locale);
        let snapshot = first;
        let result: PortfolioSnapshot | PortfolioDetail;
        if (action) {
          const visible = PORTFOLIO_MODULES.flatMap(module => first.modules[module]).find(card => card.actionId === action.actionId);
          if (first.batchId !== action.batchId || !visible) throw portfolioFailure(404, 'ACTION_NOT_VISIBLE', 'changed');
          const detail = decodeDetail(await deps.provider(expected.taiko_id, action));
          if (detail.batchId !== first.batchId || detail.sourcePublicationId !== first.sourcePublicationId ||
              detail.fingerprint !== first.fingerprint || detail.evidenceRevision.catalogRevision !== first.catalogRevision ||
              detail.evidenceRevision.cohortRevision !== first.cohortRevision || signature(detail.card) !== signature(visible)) throw portfolioFailure(409, 'PORTFOLIO_CHANGED', 'changed');
          // A rotation can happen while its explanation is fetched. Verify the offered action again.
          const latest = decodeSnapshot(await deps.provider(expected.taiko_id));
          verifyPublication(latest);
          const stillVisible = PORTFOLIO_MODULES.flatMap(module => latest.modules[module]).find(card => card.actionId === action.actionId);
          if (latest.batchId !== first.batchId || latest.fingerprint !== first.fingerprint ||
              latest.catalogRevision !== first.catalogRevision || latest.cohortRevision !== first.cohortRevision || !stillVisible ||
              signature(stillVisible) !== signature(visible)) throw portfolioFailure(409, 'PORTFOLIO_CHANGED', 'changed');
          snapshot = latest;
          result = { ...detail, profileId: String(expected.id), card: catalogCard(detail.card, catalog.songs, preferences?.locale) };
        } else {
          result = { schemaVersion: 1, profileId: String(expected.id), batchId: first.batchId,
            sourcePublicationId: first.sourcePublicationId, sourceSequence: first.sourceSequence, fingerprint: first.fingerprint,
            generatedAt: first.generatedAt, catalogRevision: first.catalogRevision, cohortRevision: first.cohortRevision,
            viewerCatalogRevision: catalog.revision, modules };
        }
        if (catalogView(await deps.catalog(), expected.source, preferences?.region).revision !== catalog.revision) throw portfolioFailure(409, 'CATALOG_MISMATCH', 'changed');
        verifyPublication(first);
        await verifyBinding();
        return { result, snapshot };
      });
    } catch (error) {
      if (error instanceof PortfolioProviderError) throw portfolioFailure(error.state === 'waiting' ? 409 : error.state === 'missing' ? 404 : 503,
        error.state === 'waiting' ? 'PUBLICATION_MISMATCH' : error.state === 'missing' ? 'PORTFOLIO_NOT_FOUND' : 'PROVIDER_UNAVAILABLE', action && error.state === 'missing' ? 'changed' : error.state);
      if (typeof error === 'object' && error && 'statusCode' in error) throw error;
      throw portfolioFailure(503, 'PORTFOLIO_UNAVAILABLE');
    }
  };
}

export function createPortfolioService(deps: PortfolioDependencies) {
  const read = createPortfolioReader(deps);
  return async (userId: number, action?: { batchId: string; actionId: string }, preferences?: Presentation) => (await read(userId, action, preferences)).result;
}
