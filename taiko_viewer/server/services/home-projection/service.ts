import { buildTodayPlan, computeGrowth } from '../account/growth';
import { getSongCatalog } from '../content/songs';
import { playerPresentation, type Presentation } from '../../internal/account/presentation.ts';
import type { RecentGrowthResponse } from '~/types/player-growth';
import { productStore } from '~/server/utils/account-db';
import { homeRow } from '../../infrastructure/da2/home-projection';
import { recentCursor } from '../../infrastructure/da2/growth-recent';
import { currentPoint } from '../../infrastructure/da2/measurements';
import { assertBindingIdentity } from '../../internal/account/binding-identity';
import { getCurrentBindingRow } from '../../internal/account/shared';
import { GROWTH_ALGORITHM_VERSION, GROWTH_MEASUREMENT_VERSION } from '../growth-history/constants';
import { matchesPublication } from '../growth-history/evidence';
import { loadGoalFacts } from '../growth-history/goals';
import { mergeRecentFacts, RECENT_FACT_LIMIT } from '../growth-recent/service';
import { GROWTH_RECENT_ALGORITHM_VERSION } from '../growth-recent/store';
import { overviewGoals, recordMeasurement } from '../account/growth';
import { scorePublication, withDomainScoreRead } from '../taiko-domain/publication';
import { readGoalSnapshot } from '../goals/snapshot';
import { restore } from './checkpoint';
import { buildOnce, homeVersion, projectRecent, type Binding, type BuildKey, type Projection } from './build';

export function projectionFailure(error: unknown) {
  console.warn('[home] projection unavailable', error instanceof Error ? error.name : 'unknown');
  return null;
}

export async function projectedHome(user: number, mode: 'summary' | 'read' | 'worker' | 'check', includeCheckpoint = false) {
  const [binding, version] = await Promise.all([getCurrentBindingRow(user), homeVersion()]);
  if (!binding) return null;
  const key = { user, binding: binding.id, ...version };
  const { stamp, summary, checkpoint } = await homeRow<Projection>(key, includeCheckpoint);
  if (!stamp) return null;
  if (summary) return { binding, key: { ...key, stamp }, summary, checkpoint };
  if (mode === 'check') return null;
  const pending = buildOnce({ ...key, stamp }, binding);
  // Never hold the document for the first import of an account.
  if (mode === 'summary') { void pending.catch(projectionFailure); return null; }
  const result = await pending;
  if (!result) return null;
  if (!includeCheckpoint) return { binding, key: { ...key, stamp }, summary: result, checkpoint: null };
  // Recheck the publication after joining a concurrent builder. Never pair
  // the previous summary with the bytes from a newer publication.
  const saved = await homeRow<Projection>(key, true);
  return saved.stamp === stamp && saved.summary
    ? { binding, key: { ...key, stamp }, summary: saved.summary, checkpoint: saved.checkpoint } : null;
}

type Home = NonNullable<Awaited<ReturnType<typeof projectedHome>>>;

async function recentFacts({ key, binding: profile, summary }: Home): Promise<RecentGrowthResponse | undefined> {
  const { user, binding } = key;
  let { recent } = summary;
  const cursor = profile.source === 'manual' ? null : await recentCursor(user, binding);
  const { current } = recent;
  const caughtUp = current && cursor?.token === current.token && cursor.algorithmVersion === GROWTH_RECENT_ALGORITHM_VERSION;
  // An acknowledgement normally advances straight to the saved boundary.
  // If a different tab acknowledged an intermediate sync, recompute its window.
  if (current && !caughtUp && ((cursor?.token ?? null) !== recent.token || (cursor?.algorithmVersion ?? null) !== recent.algorithm)) {
    const row = await homeRow<Projection>(key, true);
    if (row.stamp !== key.stamp || !row.checkpoint) return;
    const state = await restore(row.checkpoint);
    if (!state) return;
    recent = projectRecent(user, profile, state, cursor);
  }
  const required = !!current && !caughtUp && recent.required;
  const facts = required ? mergeRecentFacts(user, binding, recent.facts,
    await loadGoalFacts(productStore(), user, binding, '1970-01-01T00:00:00.000Z', '2100-01-01T00:00:00.000Z'),
    new Set(recent.revisions)) : [];
  return {
    profileId: String(binding), observedAt: current?.observedAt ?? null,
    state: !current ? 'unavailable' : required ? 'new' : 'caught-up',
    facts: facts.slice(-RECENT_FACT_LIMIT).reverse(), totalFacts: facts.length,
    boundary: { acknowledgedToken: cursor?.token ?? null, currentToken: current?.token ?? null,
      acknowledgeRequired: required, recovered: required && recent.recovered }
  };
}

// Preserve the existing on-visit measurement semantics. Background preparation
// alone must never create an observation for a user who did not open Viewer.
async function onVisit(key: BuildKey, binding: Binding, summary: Projection) {
  const { user, modelRevision } = key;
  const { scoreRevision, playerState } = summary.overview;
  if (await currentPoint(user, binding.id, scoreRevision, modelRevision, GROWTH_MEASUREMENT_VERSION, GROWTH_ALGORITHM_VERSION)) return;
  await withDomainScoreRead(binding.taiko_id, async () => {
    assertBindingIdentity(binding, await getCurrentBindingRow(user));
    const current = scorePublication(binding.taiko_id)?.files.current;
    const snapshot = current ? { revision: current.sha256, capturedAt: new Date().toISOString() } : await readGoalSnapshot(binding.taiko_id);
    if (snapshot.revision === scoreRevision && (await homeVersion()).model === key.model)
      await recordMeasurement(user, binding, snapshot, playerState, summary.dimensions);
  });
}

// Invoked inside the report's score lease. Read-only consumers such as
// My Taiko may use existing history but must never trigger a write.
export async function readReport(user: number, binding: Binding, mode: 'visit' | 'history' | 'check') {
  if (binding.source === 'manual' || !scorePublication(binding.taiko_id)) return null;
  const home = await projectedHome(user, mode === 'check' ? 'check' : 'read', true).catch(projectionFailure);
  if (!home?.checkpoint) return null;
  assertBindingIdentity(binding, home.binding);
  const state = await restore(home.checkpoint);
  if (!state || !matchesPublication(binding.taiko_id, home.summary.overview.scoreRevision, state.cursor, state.truncated)) return null;
  if (mode === 'visit') await onVisit(home.key, home.binding, home.summary).catch(projectionFailure);
  return { user, binding: home.binding, overview: home.summary.overview, state };
}

export type GrowthReport = NonNullable<Awaited<ReturnType<typeof readReport>>>;

// Home keeps one history checkpoint per binding. A different browsing market
// changes the three proposed charts, never the history or rating measurement.
async function regionalPlan(home: Home, preferences?: Presentation) {
  const { binding, summary, key } = home;
  const { region } = playerPresentation(binding.source, preferences);
  const { overview } = summary;
  if (!summary.hasScores || (summary.planRegion ?? 'cn') === region) return overview;
  return withDomainScoreRead(binding.taiko_id, async () => {
    assertBindingIdentity(binding, await getCurrentBindingRow(key.user));
    const snapshot = await readGoalSnapshot(binding.taiko_id);
    if (snapshot.revision !== overview.scoreRevision) throw new Error('Stale home summary');
    const [computed, catalog] = await Promise.all([
      computeGrowth(binding.taiko_id, 'SNAPSHOT_LIMITED', key.modelRevision, region).result,
      getSongCatalog()
    ]);
    return { ...overview, todayPlan: buildTodayPlan(snapshot, catalog, computed, binding.source, overview.playerState, region) };
  });
}

export async function readOverview(user: number, preferences?: Presentation) {
  const home = await projectedHome(user, 'read');
  if (!home) return;
  const [goals, overview] = await Promise.all([
    overviewGoals(user, home.binding.id, undefined, home.binding.source, preferences?.region), regionalPlan(home, preferences)
  ]);
  assertBindingIdentity(home.binding, await getCurrentBindingRow(user));
  void onVisit(home.key, home.binding, home.summary).catch(projectionFailure);
  return { ...overview, ...goals };
}

export async function readRecent(user: number) {
  const home = await projectedHome(user, 'read');
  if (!home) return;
  const result = await recentFacts(home);
  assertBindingIdentity(home.binding, await getCurrentBindingRow(user));
  return result;
}

export async function readSummary(user: number, preferences?: Presentation) {
  const start = performance.now();
  const home = await projectedHome(user, 'summary');
  if (!home) return;
  const { hasScores } = home.summary;
  const [goals, recent, overview] = await Promise.all([
    overviewGoals(user, home.binding.id, undefined, home.binding.source, preferences?.region),
    recentFacts(home), regionalPlan(home, preferences)
  ]);
  assertBindingIdentity(home.binding, await getCurrentBindingRow(user));
  if (hasScores) void onVisit(home.key, home.binding, home.summary).catch(projectionFailure);
  console.info('[home] summary', { via: 'projection', ms: Math.round(performance.now()-start) });
  return { profileId: overview.profileId, hasScores, playerState: hasScores ? overview.playerState : null,
    ...(hasScores && { overview: { ...overview, ...goals }, recent }) };
}
