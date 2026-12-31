import type { Presentation } from '../../internal/account/presentation.ts';
import { chartLocked, type GoalConnection, type PlayerDb } from './store.ts';
import { createError } from 'h3';
import type { CustomGoalType, PlayerGoal, PortfolioGoalPreview } from '../../../types/player-goal.ts';
import { PORTFOLIO_MODULES } from '../../../types/recommendation-portfolio.ts';
import { canAdoptFrozenGoal, frozenGoalRule } from '../../../utils/portfolioGoalIntent.ts';
import { goalBaseline, goalOptions, goalTarget } from '../../../utils/playerGoal.ts';
import { getCurrentBindingRow } from '../../internal/account/shared';
import { productStore } from '../../utils/account-db';
import { readPortfolioGoalAction } from '../recommendation-portfolio';
import { withDomainScoreRead } from '../taiko-domain/publication.ts';
import { readGoalSnapshot } from './snapshot';
import { GoalConflict, mutateGoal } from './store';

type Binding = NonNullable<Awaited<ReturnType<typeof getCurrentBindingRow>>>;
type Selection = Pick<PortfolioGoalPreview, 'profileId' | 'batchId' | 'actionId' | 'publicationId'>;
const invalid = () => createError({ statusCode: 400, statusMessage: 'invalid-portfolio-goal' });
const changed = () => createError({ statusCode: 409, statusMessage: 'portfolio-goal-changed' });

function selection(body: Record<string, unknown>, writing: boolean): Selection {
  const keys = ['profileId', 'batchId', 'actionId', 'publicationId'];
  if (writing) keys.push('choice', 'expectedActiveGoalId', 'scoreRevision');
  if (!body || Object.keys(body).some(k => !keys.includes(k))) throw invalid();
  const { profileId, batchId, actionId, publicationId } = body;
  if (typeof profileId !== 'string' || !/^\d+$/.test(profileId)
    || typeof batchId !== 'string' || !/^[a-f0-9]{32}$/.test(batchId)
    || typeof actionId !== 'string' || !/^[a-f0-9]{64}$/.test(actionId)
    || typeof publicationId !== 'string' || !/^[a-f0-9]{32}$/.test(publicationId)) throw invalid();
  return { profileId, batchId, actionId, publicationId };
}

async function currentBinding(userId: number, profileId: string) {
  const binding = await getCurrentBindingRow(userId);
  if (!binding || String(binding.id) !== profileId) throw changed();
  if (binding.source === 'manual') throw invalid();
  return binding;
}

async function offer(userId: number, key: Selection, binding: Binding, db: PlayerDb | GoalConnection, locked: boolean, preferences?: Presentation) {
  const { snapshot, result: detail } = await readPortfolioGoalAction(userId, key, locked ? binding : undefined, preferences);
  if (!('card' in detail) || detail.profileId !== key.profileId || detail.sourcePublicationId !== key.publicationId) throw changed();
  const { card } = detail;
  const scores = await readGoalSnapshot(binding.taiko_id, true);
  const records = scores.current.songs?.filter(r => Number(r.song_no) === card.songId && Number(r.level) === card.course) || [];
  const lockedChart = await chartLocked(db,binding.taiko_id, card.songId, card.course);
  const baseline = goalBaseline(records[0], scores.revision, scores.capturedAt, scores.provenance ? 'complete' : 'unknown');
  baseline.provenance = scores.provenance;
  const editable = !lockedChart && records.length <= 1;
  const custom = editable && baseline.provenance ? goalOptions(baseline, binding.source) : [];
  const rule = frozenGoalRule(detail);
  const recommended = editable && canAdoptFrozenGoal(rule, baseline, custom);
  const preview: PortfolioGoalPreview = { ...key, scoreRevision: scores.revision, custom, recommended };
  const rank = PORTFOLIO_MODULES.flatMap(module => snapshot.modules[module]).findIndex(c => c.actionId === key.actionId) + 1;
  return { preview, card, rule, baseline, rank, generatedAt: new Date(snapshot.generatedAt).toISOString() };
}

export async function previewPortfolioGoal(userId: number, body: Record<string, unknown>, preferences?: Presentation) {
  const key = selection(body, false);
  const binding = await currentBinding(userId, key.profileId);
  return withDomainScoreRead(binding.taiko_id, async () => {
    const { preview } = await offer(userId, key, binding, productStore(), false, preferences);
    const latest = await currentBinding(userId, key.profileId);
    if (latest.taiko_id !== binding.taiko_id || latest.source !== binding.source) throw changed();
    return preview;
  });
}

export async function savePortfolioGoal(userId: number, body: Record<string, unknown>, preferences?: Presentation) {
  const key = selection(body, true);
  const { expectedActiveGoalId, choice, scoreRevision } = body;
  if (!(expectedActiveGoalId === null || (typeof expectedActiveGoalId === 'string' && /^\d+$/.test(expectedActiveGoalId)))
    || typeof choice !== 'string' || typeof scoreRevision !== 'string' || !/^[a-f0-9]{64}$/.test(scoreRevision)) throw invalid();
  const binding = await currentBinding(userId, key.profileId);
  try {
    const activeGoal = await withDomainScoreRead(binding.taiko_id, () => mutateGoal(productStore(), userId, key.profileId, expectedActiveGoalId, async (_active, db) => {
      const { preview, card, rule, baseline, rank, generatedAt } = await offer(userId, key, binding, db, true, preferences);
      if (preview.scoreRevision !== scoreRevision) throw changed();
      const recommended = choice === 'recommended';
      if (recommended ? !preview.recommended : !preview.custom.includes(choice as CustomGoalType)) throw invalid();
      const target = recommended ? rule! : { goalType: choice as CustomGoalType, targetData: goalTarget(choice as CustomGoalType) };
      return { ...target, profileId: key.profileId, songId: card.songId, difficultyType: card.course, title: card.title,
        starLevel: card.stars, baselineVersion: 1, baseline, source: 'portfolio', sourceBasis: card.module,
        sourceMode: recommended ? 'recommended' : 'custom', sourceRank: rank, sourceRevision: scoreRevision, sourceGeneratedAt: generatedAt,
        portfolio: { batchId: key.batchId, actionId: key.actionId, publicationId: key.publicationId, label: card.goal },
        status: 'active', createdAt: '', cancelledAt: null, unavailable: false } satisfies Omit<PlayerGoal, 'id'>;
    }, { taikoId: binding.taiko_id, source: binding.source }));
    return { profileId: key.profileId, activeGoal };
  } catch (error) {
    if (error instanceof GoalConflict || (error as { code?: string })?.code === 'ER_DUP_ENTRY') throw changed();
    throw error;
  }
}
