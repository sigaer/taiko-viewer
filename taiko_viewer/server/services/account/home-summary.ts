import { accountRegion } from '../../../utils/arcadeRegion.ts';
import { createError } from "h3";
import { hasLegacyScoreEvidence } from "@sakura-taiko/contract";
import { currentPoint } from "../../infrastructure/da2/measurements";
import { assertBindingIdentity, captureBindingIdentity } from "../../internal/account/binding-identity";
import { getCurrentBindingRow } from "../../internal/account/shared";
import { getDomainScoreReader } from "../taiko-domain/read";
import { withDomainScoreRead } from "../taiko-domain/publication";
import { GROWTH_ALGORITHM_VERSION, GROWTH_MEASUREMENT_VERSION } from "../growth-history/constants";
import { getGrowthModelRevision } from "../growth-history/model-revision";
import { computeGrowth } from "./growth";
import { buildPlayerGrowthState, GROWTH_DIMENSION_ORDER } from "~/utils/playerGrowth";
import type { HomeScoresPayload } from "~/utils/homeState";

async function currentAbility(userId: number, bindingId: number, source: string, revision: string, provider: string) {
  const model = await getGrowthModelRevision();
  const point = await currentPoint(userId, bindingId, revision, model, GROWTH_MEASUREMENT_VERSION, GROWTH_ALGORITHM_VERSION).catch(() => null);
  if (point && Number.isInteger(point.sampleCount) && point.sampleCount > 0 && Number.isFinite(point.rating)
    && GROWTH_DIMENSION_ORDER.every(key => Number.isFinite(point.dimensions?.[key]))) {
    const skills = GROWTH_DIMENSION_ORDER.map(key => ({ key, value: point.dimensions[key]! }));
    return { state: buildPlayerGrowthState(skills, point.sampleCount, "SNAPSHOT_LIMITED", point.rating), source: "measurement" };
  }
  // This is the same computation as Overview. Neither rating nor skill aggregates use history.
  const computation = computeGrowth(source, "SNAPSHOT_LIMITED", model, accountRegion(provider));
  const { playerState } = await computation.result;
  return { state: buildPlayerGrowthState(playerState.dimensions, playerState.sampleCount, "SNAPSHOT_LIMITED", playerState.overallRating),
    source: computation.retained ? "retained" : "computed" };
}

export async function getHomeSummary(userId: number): Promise<HomeScoresPayload> {
  const start = performance.now();
  const binding = await getCurrentBindingRow(userId);
  if (!binding) throw createError({ statusCode: 409, statusMessage: "profile-changed" });
  const expected = captureBindingIdentity(binding);
  const profileId = String(binding.id);
  const source = binding.taiko_id;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = Promise.withResolvers<HomeScoresPayload>();
  let via = "empty";
  const read = withDomainScoreRead(source, async () => {
    assertBindingIdentity(expected, await getCurrentBindingRow(userId));
    const reader = getDomainScoreReader();
    const snapshot = await reader.currentExists(source) ? await reader.readCurrent(source) : null;
    const hasScores = Boolean(snapshot?.current.songs?.some(hasLegacyScoreEvidence));
    const summary = { profileId, hasScores, playerState: null };
    if (!hasScores || !snapshot) return summary;
    // A slow worker must not stall the document indefinitely. Keep its original
    // lease alive until it finishes, even when the page falls back to Overview.
    timer = setTimeout(() => { via = "timeout"; deadline.resolve(summary); }, 1100);
    const ability = await currentAbility(userId, Number(binding.id), source, snapshot.revision, binding.source).catch(() => null);
    via = ability?.source ?? "unavailable";
    return { ...summary, playerState: ability?.state ?? null };
  });
  try {
    const result = await Promise.race([read, deadline.promise]);
    assertBindingIdentity(expected, await getCurrentBindingRow(userId));
    console.info("[home] summary", { via, ms: Math.round(performance.now() - start) });
    return result;
  } finally {
    clearTimeout(timer);
  }
}
