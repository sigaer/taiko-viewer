import type { Presentation } from '../../internal/account/presentation.ts';
import { chartLocked } from './store.ts';
import { createError } from 'h3';
import { getCurrentBindingRow } from '../../internal/account/shared';
import { productStore } from '../../utils/account-db';
import { readOverview, projectionFailure } from '../home-projection/service';
import { getPlayerGrowthOverview } from '../account/growth';
import { getSongCatalog } from '../content/songs';
import { goalBaseline, goalOptions, goalTarget, goalChartAvailable } from '../../../utils/playerGoal';
import { GoalConflict, mutateGoal } from './store';
import { readGoalSnapshot } from './snapshot';
import { withDomainScoreRead } from '../taiko-domain/publication.ts';
import type { CustomGoalType } from '../../../types/player-goal';
import { getGrowthModelRevision } from '../growth-history/model-revision';

export async function writePlayerGoal(userId: number, body: Record<string, unknown>, cancel = false, preferences?: Presentation) {
  const started = performance.now();
  const allowed = cancel ? ['profileId', 'expectedActiveGoalId'] : ['profileId', 'expectedActiveGoalId', 'songId', 'difficultyType', 'goalType', 'scoreRevision', 'source', 'recommendationToken'];
  if (!body || typeof body !== 'object' || Object.keys(body).some(k => !allowed.includes(k)) || typeof body.profileId !== 'string' || !/^\d+$/.test(body.profileId) || !(body.expectedActiveGoalId === null || (typeof body.expectedActiveGoalId === 'string' && /^\d+$/.test(body.expectedActiveGoalId)))) throw createError({ statusCode: 400, statusMessage: 'invalid-goal-request' });
  const binding = await getCurrentBindingRow(userId);
  if (!binding || String(binding.id) !== body.profileId) throw createError({ statusCode: 409, statusMessage: 'profile-changed' });
  if (!cancel && binding.source === 'manual') throw createError({ statusCode: 400, statusMessage: 'goal-unavailable' });
  try {
    if (cancel) return { activeGoal: await mutateGoal(productStore(), userId, body.profileId, body.expectedActiveGoalId as string | null, null), profileId: body.profileId };
    if (!Number.isSafeInteger(body.songId) || !Number.isInteger(body.difficultyType) || typeof body.goalType !== 'string' || typeof body.scoreRevision !== 'string') throw createError({ statusCode: 400, statusMessage: 'invalid-goal-request' });
    if (body.source === 'ordinary-recommendation') {
      const { validateRecommendation } = await import('./recommendation');
      // Resolve installed compute identity before acquiring SQL owner locks.
      const modelRevision = await getGrowthModelRevision();
      const activeGoal = await withDomainScoreRead(binding.taiko_id, () => mutateGoal(productStore(),userId,body.profileId as string,body.expectedActiveGoalId as string|null,async (active,connection) => {
        // A retry only reads the already-owned goal; preserve its immutable
        // baseline even if a newer score has arrived since the first commit.
        if (active && active.sourceMode !== 'recommended' && active.songId===body.songId && active.difficultyType===body.difficultyType && active.goalType===body.goalType) return active;
        const {receipt,baseline,options,song} = await validateRecommendation(userId,binding,body.recommendationToken,connection,modelRevision);
        if (receipt.songId !== body.songId || receipt.difficultyType !== body.difficultyType || receipt.revision !== body.scoreRevision) throw new GoalConflict('recommendation-changed');
        if (!options.includes(body.goalType as CustomGoalType)) throw createError({statusCode:400,statusMessage:'goal-unavailable'});
        return {profileId:String(binding.id),songId:receipt.songId,difficultyType:receipt.difficultyType,title:song!.song_name,starLevel:Number(song![`level_${receipt.difficultyType}` as keyof typeof song]),goalType:body.goalType as CustomGoalType,baselineVersion:1,baseline,source:'ordinary-recommendation',sourceBasis:receipt.basis,sourceMode:'ordinary',sourceRank:receipt.rank,sourceRevision:receipt.revision,sourceGeneratedAt:receipt.generatedAt,targetData:goalTarget(body.goalType as CustomGoalType),status:'active',createdAt:'',cancelledAt:null,unavailable:false};
      },{taikoId:binding.taiko_id,source:binding.source}));
      return {activeGoal,profileId:String(binding.id)};
    }
    if (body.source !== undefined || body.recommendationToken !== undefined) throw createError({statusCode:400,statusMessage:'invalid-goal-source'});
    const overview = await readOverview(userId, preferences).catch(projectionFailure) ?? await getPlayerGrowthOverview(userId, { preferences });
    if (overview.profileId !== body.profileId) throw new GoalConflict('profile-changed');
    const index = overview.todayPlan.items.findIndex(item => item.songId === body.songId && item.difficultyType === body.difficultyType);

    // Source leases precede SQL owner/FK locks for every score-consuming mutation.
    const activeGoal = await withDomainScoreRead(binding.taiko_id, () => mutateGoal(productStore(), userId, body.profileId as string, body.expectedActiveGoalId as string | null, async (active, connection) => {
      if (active && active.sourceMode !== 'recommended' && active.songId === body.songId && active.difficultyType === body.difficultyType && active.goalType === body.goalType) return active;
      if (index < 0 || overview.scoreRevision !== body.scoreRevision) throw new GoalConflict('stale-plan');
      const item = overview.todayPlan.items[index];
      const [snapshot, catalog] = await Promise.all([readGoalSnapshot(binding.taiko_id, true), getSongCatalog()]);
      if (snapshot.revision !== overview.scoreRevision) throw new GoalConflict('score-changed');
      const available = goalChartAvailable(catalog.find(song => Number(song.id) === item.songId), item.difficultyType, binding.source, preferences?.region);
      const baseline = goalBaseline(snapshot.current.songs?.find(row => Number(row.song_no) === item.songId && Number(row.level) === item.difficultyType), snapshot.revision, snapshot.capturedAt);
      const lockedChart = await chartLocked(connection,binding.taiko_id,item.songId,item.difficultyType);
      baseline.provenance = lockedChart ? null : snapshot.provenance;
      const type = body.goalType as CustomGoalType;
      if (!baseline.provenance || !goalOptions(baseline, binding.source, available).includes(type)) throw createError({ statusCode: 400, statusMessage: 'goal-unavailable' });
      return { profileId: String(binding.id), songId: item.songId, difficultyType: item.difficultyType, title: item.title, starLevel: item.starLevel, goalType: type, baselineVersion: 1, baseline, source: 'today-plan', sourceBasis: item.targetDimension, sourceMode: item.reason === 'general-fallback' ? 'general-fallback' : 'dimension', sourceRank: index + 1, sourceRevision: overview.scoreRevision!, sourceGeneratedAt: overview.sourceGeneratedAt!, targetData: goalTarget(type), status: 'active', createdAt: '', cancelledAt: null, unavailable: false };
    }, { taikoId: binding.taiko_id, source: binding.source }));
    return { activeGoal, profileId: String(binding.id) };
  } catch (error) {
    if (error instanceof GoalConflict || (error as { code?: string })?.code === 'ER_DUP_ENTRY') throw createError({ statusCode: 409, statusMessage: 'goal-conflict' });
    throw error;
  } finally { console.info('[player-goal] mutation', { durationMs: Math.round(performance.now() - started), cancel }); }
}
