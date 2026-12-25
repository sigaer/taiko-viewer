import { recentCursor, acknowledgeCursor } from '../../infrastructure/da2/growth-recent.ts';
import { assertBindingIdentity, captureBindingIdentity } from "../../internal/account/binding-identity";
import { sourceLifecycleFailure } from "../../internal/account/source-lifecycle";
import { scorePublication, withDomainScoreRead } from "../taiko-domain/publication.ts";
import { createError } from "h3";
import type { GrowthFact, RecentGrowthAcknowledgeResponse, RecentGrowthResponse } from "~/types/player-growth";
import { productStore } from "~/server/utils/account-db";
import { getCurrentBindingRow } from "~/server/internal/account/shared";
import { readGoalSnapshot } from "~/server/services/goals/snapshot";
import { getSongCatalog } from "~/server/services/content";
import { loadGoalFacts } from "~/server/services/growth-history/goals";
import { loadGrowthScoreEvidence, type GrowthObservation } from "~/server/services/growth-history/evidence";
import { deriveProgressForCalendarDays } from "~/utils/dailyProgress";
import { projectScoreFacts, sortGrowthFacts } from "~/utils/growthHistory";
import { canonicalGrowthProjection } from "~/utils/canonicalGrowth.ts";
import { chartBaselineRevisions, recentEligibleObservations, selectRecentObservationWindow } from "./boundary";
import { createPublicationRetention } from "../growth-history/retention";
import { GROWTH_RECENT_ALGORITHM_VERSION } from "./store";

const latestObservation = createPublicationRetention<{
  catalog: Awaited<ReturnType<typeof getSongCatalog>>;
  token: string;
  observedAt: string;
}>({ ttlMs: 10 * 60_000, limit: 128 });

export const RECENT_FACT_LIMIT = 24;
export const RECENT_SCORE_TYPES = new Set(["score-pb", "ng-reduced", "combo-improved", "clear", "fc", "df", "rank-upgrade"]);
const isHexToken = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

const factsForObservations = async (
  userId: number,
  bindingId: number,
  taikoId: string,
  evidence: Awaited<ReturnType<typeof loadGrowthScoreEvidence>>,
  catalog: Awaited<ReturnType<typeof getSongCatalog>>,
  observations: GrowthObservation[]
) => {
  if (!observations.length) return [] as GrowthFact[];
  const revisions = new Set(observations.flatMap(item => [item.revision, item.contentRevision].filter((value): value is string => Boolean(value))));
  const eventDays = [...new Set(observations.flatMap(item => item.eventDays))];
  const db = productStore();
  const [current, goalFacts] = await Promise.all([
    readGoalSnapshot(taikoId).catch(error => { throw error; }),
    loadGoalFacts(db, userId, bindingId, "1970-01-01T00:00:00.000Z", "2100-01-01T00:00:00.000Z").catch(error => { throw error; })
  ]);
  const titles = new Map(catalog.map(song => [Number(song.id), song.song_name]));
  // No current revision is given to the replay: it would relabel every fact of a
  // chart still in the current scores with the current's revision, and a sync
  // stored as a delta never shares that revision, so the newest sync would show
  // nothing. Left alone, each fact keeps the revision of the sync that proved it.
  const days = current && eventDays.length
    ? deriveProgressForCalendarDays(current.current.songs || [], evidence.snapshots, eventDays, song => titles.get(Number(song.song_no)) || song.song_name || `#${song.song_no}`)
    : [];
  const scoreFacts = projectScoreFacts(userId, bindingId, days).filter(fact => RECENT_SCORE_TYPES.has(fact.type) && Boolean(fact.evidence.sourceRevision && revisions.has(fact.evidence.sourceRevision)));
  return mergeRecentFacts(userId, bindingId, scoreFacts, goalFacts, revisions);
};

export function mergeRecentFacts(userId: number, bindingId: number, scoreFacts: GrowthFact[], goalFacts: GrowthFact[], revisions: Set<string>) {
  const completed = goalFacts.filter(fact => Boolean(fact.evidence.sourceRevision && revisions.has(fact.evidence.sourceRevision)));
  return canonicalGrowthProjection(String(userId), String(bindingId), sortGrowthFacts([...scoreFacts, ...completed])).facts;
}

export async function getRecentGrowth(userId: number): Promise<RecentGrowthResponse> {
  const binding = await getCurrentBindingRow(userId);
  if (!binding) throw createError({ statusCode: 400, statusMessage: "请先绑定鼓众 ID" });
  const bindingId = Number(binding.id);
  const expected = captureBindingIdentity(binding);
  return withDomainScoreRead(binding.taiko_id, async () => {
    assertBindingIdentity(expected, await getCurrentBindingRow(userId));
    if (binding.source === "manual") {
      return { profileId: String(bindingId), state: "unavailable", observedAt: null, facts: [], totalFacts: 0, boundary: { acknowledgedToken: null, currentToken: null, acknowledgeRequired: false, recovered: false } };
    }
    // Only skip replay when the live cursor is already at the verified end
    // of this publication. Unseen changes and acknowledgements use full evidence.
    const commit = scorePublication(binding.taiko_id)?.commitId;
    const key = commit ? `${binding.taiko_id}:${commit}` : null;
    const latest = key ? latestObservation.get(key) : undefined;
    const [cursor, catalog] = await Promise.all([recentCursor(userId, bindingId), getSongCatalog()]);
    if (latest && latest.catalog === catalog && cursor?.algorithmVersion === GROWTH_RECENT_ALGORITHM_VERSION && cursor.token === latest.token) {
      assertBindingIdentity(expected, await getCurrentBindingRow(userId));
      return {
        profileId: String(bindingId), state: "caught-up", observedAt: latest.observedAt, facts: [], totalFacts: 0,
        boundary: { acknowledgedToken: cursor.token, currentToken: latest.token, acknowledgeRequired: false, recovered: false }
      };
    }
    const evidence = await loadGrowthScoreEvidence(binding.taiko_id);
    const window = selectRecentObservationWindow(evidence.observations, cursor, chartBaselineRevisions(evidence));
    const current = window.current;
    if (!current) {
      assertBindingIdentity(expected, await getCurrentBindingRow(userId));
      return { profileId: String(bindingId), state: "unavailable", observedAt: null, facts: [], totalFacts: 0, boundary: { acknowledgedToken: cursor?.token || null, currentToken: null, acknowledgeRequired: false, recovered: false } };
    }
    if (key && !evidence.invalidFiles) {
      latestObservation.set(key, { catalog, token: current.token, observedAt: current.observedAt });
    }
    const allFacts = await factsForObservations(userId, bindingId, binding.taiko_id, evidence, catalog, window.selected);
    const facts = allFacts.slice(-RECENT_FACT_LIMIT).reverse();
    const acknowledgeRequired = window.acknowledgeRequired;
    assertBindingIdentity(expected, await getCurrentBindingRow(userId));
    return {
      profileId: String(bindingId),
      state: acknowledgeRequired ? "new" : "caught-up",
      observedAt: current.observedAt,
      facts,
      totalFacts: allFacts.length,
      boundary: {
        acknowledgedToken: cursor?.token || null,
        currentToken: current.token,
        acknowledgeRequired,
        recovered: window.recovered
      }
    };
  });

}

type AcknowledgeInput = { profileId?: unknown; expectedBoundary?: unknown; acknowledgeToken?: unknown };

export async function acknowledgeRecentGrowth(userId: number, body: AcknowledgeInput, latest?: (binding: string) => Promise<GrowthObservation | null | undefined>): Promise<RecentGrowthAcknowledgeResponse> {
  const profileId = String(body?.profileId || "");
  const expectedBoundary = body?.expectedBoundary === null ? null : String(body?.expectedBoundary || "");
  const acknowledgeToken = String(body?.acknowledgeToken || "");
  if (!/^\d+$/.test(profileId) || (expectedBoundary !== null && !isHexToken(expectedBoundary)) || !isHexToken(acknowledgeToken)) {
    throw createError({ statusCode: 400, statusMessage: "invalid-recent-boundary" });
  }
  const initialBinding = await getCurrentBindingRow(userId);
  if (!initialBinding || String(initialBinding.id) !== profileId || initialBinding.source === "manual") throw createError({ statusCode: 409, statusMessage: "profile-changed" });
  const expected = captureBindingIdentity(initialBinding);
  return withDomainScoreRead(expected.taiko_id, async () => {
    assertBindingIdentity(expected, await getCurrentBindingRow(userId));
    let current = await latest?.(profileId);
    if (current === undefined) {
      const evidence = await loadGrowthScoreEvidence(expected.taiko_id);
      current = recentEligibleObservations(evidence.observations, chartBaselineRevisions(evidence)).at(-1);
    }
    if (!current || current.token !== acknowledgeToken) throw createError({ statusCode: 409, statusMessage: "recent-boundary-changed" });

    return acknowledgeCursor(
      {taikoId: initialBinding.taiko_id, source: initialBinding.source}, expectedBoundary,
      {userId, bindingId: Number(initialBinding.id), token: current.token, observationRevision: current.revision, observedAt: current.observedAt}
    );
  }).catch(error => { throw sourceLifecycleFailure(error); });
}
