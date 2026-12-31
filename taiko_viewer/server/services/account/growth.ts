import { accountRegion, regionalSong, type ArcadeRegion } from '../../../utils/arcadeRegion.ts';
import { playerPresentation, type Presentation } from '../../internal/account/presentation.ts';
import { assertBindingIdentity, captureBindingIdentity } from "../../internal/account/binding-identity";
import { withDomainScoreRead, scorePublication } from "../taiko-domain/publication.ts";
import { readRecentCompletedGoal } from '../goals/evaluation-store';
import { readGoalSnapshot } from "../goals/snapshot";
import { readActiveGoal } from "../goals/store";
import { productStore } from "~/server/utils/account-db";
import { goalBaseline, goalOptions, goalChartAvailable } from "~/utils/playerGoal";
import { getDomainScoreReader } from "../taiko-domain/read.ts";
import { createError } from "h3";
import type { GrowthDailyProgress, GrowthDataMode, GrowthPlanItem, PlayerGrowthOverview } from "~/types/player-growth";
import { buildPlayerGrowthState, growthCalendarDay } from "~/utils/playerGrowth";
import { deriveDailyProgress } from "~/utils/dailyProgress";
import { resolveDifficultyPresentation } from "~/utils/difficulty";
import { getSongCatalog } from "~/server/services/content/songs";
import { getCurrentBindingRow } from "~/server/internal/account/shared";
import type { LegacyScorePayload as UserdataPayload, LegacyScoreRecord as UserdataSong } from "../../domain/score-read-contract.ts";
import { runGrowthPythonJson } from "./personal";
import { loadGrowthScoreEvidence } from "../growth-history/evidence";
import { getGrowthModelRevision } from "../growth-history/model-revision";
import { createPublicationRetention } from "~/server/services/growth-history/retention";
import { readDailyAbilityArchive } from "../growth-history/daily-archive";
import { upsertGrowthMeasurement } from "../growth-history/measurements";
import { legacyScoreReader } from "@sakura-taiko/contract";

const TIMEZONE = "Asia/Shanghai" as const;

const numberValue = legacyScoreReader("viewer-overview-v1");

const chartKey = (song: Pick<UserdataSong, "song_no" | "level">) => `${numberValue(song.song_no)}:${numberValue(song.level)}`;
const scoreValue = (song?: UserdataSong) => numberValue(song?.high_score);
const buildDailyProgress = (current: UserdataPayload, catalog: Awaited<ReturnType<typeof getSongCatalog>>, history: Awaited<ReturnType<typeof loadGrowthScoreEvidence>>["snapshots"]): GrowthDailyProgress => {
  const titles = new Map(catalog.map(song => [Number(song.id), song.song_name]));
  return deriveDailyProgress(current.songs || [], history, growthCalendarDay(new Date(), TIMEZONE), song => titles.get(Number(song.song_no)) || song.song_name || `#${song.song_no}`);
};

// The computation is a pure function of the published scores and the model, and
// starting it costs a fresh process every time. Home is reopened far more often
// than scores change, so its result is kept per publication and model revision.
type GrowthComputation = Awaited<ReturnType<typeof runGrowthPythonJson>>;
const retainedComputation = createPublicationRetention<GrowthComputation>({ ttlMs: 10 * 60_000, limit: 256 });
// Keep the small day projection even when the full replay is too large to retain.
// The catalog returns one frozen array per release. Goals and account state are
// still read afresh, and callers supplying their own evidence always use it.
type DayProjection = {
  catalog: Awaited<ReturnType<typeof getSongCatalog>>;
  day: string;
  progress: GrowthDailyProgress;
  mode: GrowthDataMode;
};
const retainedDay = createPublicationRetention<DayProjection>({ ttlMs: 10 * 60_000, limit: 128 });

const inFlightComputation = new Map<string, Promise<GrowthComputation>>();

export function computeGrowth(taikoId: string, mode: GrowthDataMode, modelRevision: string | null, region: ArcadeRegion = "cn"): { result: Promise<GrowthComputation>; retained: boolean } {
  const commit = scorePublication(taikoId)?.commitId;
  if (!commit || !modelRevision) return { result: runGrowthPythonJson(taikoId, mode, 3, { locale: "zh", region }), retained: false };
  const key = `${taikoId}:${commit}:${modelRevision}:${mode}:${region}`;
  const retained = retainedComputation.get(key);
  if (retained) return { result: Promise.resolve(retained), retained: true };
  const existing = inFlightComputation.get(key);
  if (existing) return { result: existing, retained: false };
  const pending = runGrowthPythonJson(taikoId, mode, 3, { locale: "zh", region }).then(result => {
    retainedComputation.set(key, result);
    return result;
  }).finally(() => {
    if (inFlightComputation.get(key) === pending) inFlightComputation.delete(key);
  });
  inFlightComputation.set(key, pending);
  return { result: pending, retained: false };
}

type OverviewBinding = NonNullable<Awaited<ReturnType<typeof getCurrentBindingRow>>>;
type GoalSnapshot = Awaited<ReturnType<typeof readGoalSnapshot>>;
type Catalog = Awaited<ReturnType<typeof getSongCatalog>>;

export function recordMeasurement(userId: number, binding: OverviewBinding, snapshot: Pick<GoalSnapshot, 'capturedAt' | 'revision'>,
  playerState: PlayerGrowthOverview['playerState'], rawDimensions: GrowthComputation['playerState']['dimensions']) {
  const reader = getDomainScoreReader();
  const measurementDay = growthCalendarDay(snapshot.capturedAt);
  return readDailyAbilityArchive(reader, binding.taiko_id, userId, Number(binding.id), measurementDay, measurementDay)
    // A read-time calculation must not replace a value already frozen by the
    // snapshot writer/backfill, including accounts visiting Viewer first today.
    .then(async archived => archived.length ? { created: false } : upsertGrowthMeasurement(productStore(), { userId, bindingId: Number(binding.id), scoreRevision: snapshot.revision, capturedAt: snapshot.capturedAt, modelRevision: await getGrowthModelRevision(), playerState, rawDimensions }))
    .then(result => console.info("[growth-history] measurement upsert", { userId, bindingId: Number(binding.id), result: result.created ? "create" : "hit" }))
    .catch(error => console.error("[growth-history] measurement persistence failed", { userId, bindingId: Number(binding.id), error: error instanceof Error ? error.message : String(error) }));
}

export async function overviewGoals(userId: number, bindingId: number, catalog?: Catalog, source = "wahlap", region?: ArcadeRegion) {
  const activeGoal = await readActiveGoal(productStore(), userId, bindingId);
  if (activeGoal) activeGoal.unavailable = !goalChartAvailable((catalog ?? await getSongCatalog()).find(s => Number(s.id) === activeGoal.songId), activeGoal.difficultyType, source, region);
  const recentCompletedGoal = activeGoal ? null : await readRecentCompletedGoal(productStore(),userId,Number(bindingId));
  return { activeGoal, recentCompletedGoal };
}

export function buildTodayPlan(snapshot: GoalSnapshot, catalog: Catalog, computed: GrowthComputation,
  source: OverviewBinding['source'], playerState: PlayerGrowthOverview['playerState'], region = accountRegion(source)) {
  const { current } = snapshot;
  const recommendations = computed.todayPlan.items;
  const usedFallback = Boolean(computed.todayPlan.usedFallback);
  const scoreMap = new Map((current.songs || []).map((song) => [chartKey(song), song]));
  const items = recommendations.slice(0, 3).map((item: { songId: number; level: number; title: string; isUnplayed: boolean }) => {
    const song = scoreMap.get(`${item.songId}:${item.level}`);
    const catalogSong = catalog.find((entry) => Number(entry.id) === item.songId) || null;
    const difficulty = resolveDifficultyPresentation(catalogSong && regionalSong(catalogSong, region), item.level);
    if (!difficulty.difficultyType) return null;
    return { goalOptions: goalOptions(goalBaseline(song, snapshot.revision, snapshot.capturedAt), source, goalChartAvailable(catalogSong || undefined, item.level, source, region)), songId: item.songId, difficultyType: difficulty.difficultyType, starLevel: difficulty.starLevel, title: item.title, isUnplayed: item.isUnplayed, targetDimension: playerState.dataSufficiency === "ready" ? playerState.priorityDimension : null, reason: usedFallback ? "general-fallback" as const : "target-dimension" as const, currentBestScore: song ? scoreValue(song) || null : null, currentBestRank: song ? numberValue(song.best_score_rank) || null : null };
  }).filter(Boolean) as GrowthPlanItem[];
  return { items, usedFallback, targetDimension: playerState.dataSufficiency === "ready" ? playerState.priorityDimension : null };
}

export const getPlayerGrowthOverview = async (userId: number, options: { loadScoreEvidence?: typeof loadGrowthScoreEvidence; preferences?: Presentation } = {}): Promise<PlayerGrowthOverview> => {
  const requestStartedAt = performance.now();
  const authStartedAt = performance.now();
  const binding = await getCurrentBindingRow(userId);
  const authDurationMs = performance.now() - authStartedAt;
  if (!binding) throw createError({ statusCode: 400, statusMessage: "请先绑定鼓众 ID" });
  const expected = captureBindingIdentity(binding);
  return withDomainScoreRead(binding.taiko_id, async () => {
    assertBindingIdentity(expected, await getCurrentBindingRow(userId));
    const reader = getDomainScoreReader();
    if (!await reader.currentExists(binding.taiko_id)) throw createError({ statusCode: 404, statusMessage: "未找到本地成绩数据，请先在「多端同步」更新数据" });
    const scoreStartedAt = performance.now();
    const catalogPromise = getSongCatalog();
    const commit = scorePublication(binding.taiko_id)?.commitId;
    const dayKey = commit && !options.loadScoreEvidence ? `${binding.taiko_id}:${commit}` : null;
    const saved = dayKey ? retainedDay.get(dayKey) : undefined;
    const day = growthCalendarDay(new Date(), TIMEZONE);
    const evidencePromise = saved?.day === day
      ? catalogPromise.then(catalog => catalog === saved.catalog ? null : loadGrowthScoreEvidence(binding.taiko_id))
      : (options.loadScoreEvidence || loadGrowthScoreEvidence)(binding.taiko_id);
    // Until the snapshot is read these may fail unobserved; both are awaited below.
    catalogPromise.catch(() => undefined);
    evidencePromise.catch(() => undefined);
    const [snapshot, modelRevision] = await Promise.all([readGoalSnapshot(binding.taiko_id), getGrowthModelRevision().catch(() => null)]);
    const { current } = snapshot;
    // The computation reads only the current scores, so it need not wait for the
    // history replay. Its one use of the mode is "no data at all", and a current
    // without songs gives it no samples either way: the result is the same for
    // the mode known now and the one the history decides below.
    const { region } = playerPresentation(binding.source, options.preferences);
    const computation = computeGrowth(binding.taiko_id, current.songs?.length ? "SNAPSHOT_LIMITED" : "INSUFFICIENT", modelRevision, region);
    const computePromise = computation.result;
    computePromise.catch(() => undefined);
    const [catalog, scoreEvidence] = await Promise.all([catalogPromise, evidencePromise]);
    const history = scoreEvidence?.snapshots ?? [];
    const scoreDurationMs = performance.now() - scoreStartedAt;
    const mode: GrowthDataMode = !scoreEvidence ? saved!.mode : history.some((item) => item.full) ? "FULL_HISTORY" : current.songs?.length ? "SNAPSHOT_LIMITED" : "INSUFFICIENT";
    const computeWaitStartedAt = performance.now();
    const computed = await computePromise;
    const computeWaitDurationMs = performance.now() - computeWaitStartedAt;
    const stateAggregationStartedAt = performance.now();
    const playerState = buildPlayerGrowthState(computed.playerState.dimensions, computed.playerState.sampleCount, mode, computed.playerState.overallRating);
    const measurementPromise = recordMeasurement(userId, binding, snapshot, playerState, computed.playerState.dimensions);
    const stateAggregationDurationMs = performance.now() - stateAggregationStartedAt;
    const stateDurationMs = stateAggregationDurationMs;
    const progressStartedAt = performance.now();
    const dailyProgressPromise = Promise.resolve().then(() => {
      if (!scoreEvidence) return structuredClone(saved!.progress);
      const progress = buildDailyProgress(current, catalog, history);
      if (dayKey && !scoreEvidence.invalidFiles && progress.calendarDay === day && progress.events.length <= 256) {
        retainedDay.set(dayKey, { catalog, day, mode, progress: structuredClone(progress) });
      }
      return progress;
    });
    const planStartedAt = performance.now();
    const todayPlan = buildTodayPlan(snapshot, catalog, computed, binding.source, playerState, region);
    const { items, usedFallback } = todayPlan;
    const planDurationMs = performance.now() - planStartedAt;
    const dailyProgress = await dailyProgressPromise;
    await measurementPromise;
    const progressDurationMs = performance.now() - progressStartedAt;
    console.info("[player-growth] overview timing", {
      userId,
      authDurationMs: Math.round(authDurationMs),
      scoreDurationMs: Math.round(scoreDurationMs),
      stateDurationMs: Math.round(stateDurationMs),
      planDurationMs: Math.round(planDurationMs),
      pythonDurationMs: Number(computed.timing?.totalPythonMs || 0),
      computeWaitDurationMs: Math.round(computeWaitDurationMs),
      computeRetained: computation.retained,
      pythonTiming: computed.timing || null,
      stateAggregationDurationMs: Math.round(stateAggregationDurationMs),
      progressDurationMs: Math.round(progressDurationMs),
      totalDurationMs: Math.round(performance.now() - requestStartedAt),
      recommendationCount: items.length,
      historyFileCount: history.length,
      dayRetained: !scoreEvidence,
      historyTotalFileCount: scoreEvidence?.totalFiles,
      historyTruncated: scoreEvidence?.truncated,
      dataMode: mode,
      recommendationFallback: usedFallback
    });
    const { activeGoal, recentCompletedGoal } = await overviewGoals(userId, binding.id, catalog, binding.source, region);
    assertBindingIdentity(expected, await getCurrentBindingRow(userId));
    return { recentCompletedGoal, profileId: String(binding.id), scoreRevision: snapshot.revision, sourceGeneratedAt: snapshot.capturedAt, activeGoal, playerState, todayPlan, dailyProgress, dataStatus: { mode, timezone: TIMEZONE } };
  });

};
