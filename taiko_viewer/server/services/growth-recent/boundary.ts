import type { GrowthObservation, GrowthScoreEvidence } from "../growth-history/evidence.ts";

const GROWTH_RECENT_ALGORITHM_VERSION = "recent-observation-v1";
type BoundaryCursor = { token: string; algorithmVersion: string };
const NON_BARRIER_EXCLUSIONS = new Set(["dispatcher-transfer"]);

export type RecentObservationWindow = {
  current: GrowthObservation | null;
  selected: GrowthObservation[];
  recovered: boolean;
  acknowledgeRequired: boolean;
};

/**
 * Revisions of authoritative syncs whose only exclusion is per chart: some of
 * their charts were last recorded by an untrusted writer, so this sync is those
 * charts' new baseline. The sync itself continues the account's chain. Its other
 * charts are real progress, and the fact projection already leaves the
 * re-baselined charts out one by one.
 */
export function chartBaselineRevisions(evidence: Pick<GrowthScoreEvidence, "snapshots" | "observations">): Set<string> {
  const verdicts = new Map<string, boolean>();
  for (const snapshot of evidence.snapshots) {
    if (!snapshot.revision) continue;
    const reasons = Object.values(snapshot.chartExclusions || {});
    const chartsOnly = !snapshot.excludedReason && reasons.length > 0 && reasons.every(reason => reason === "discontinuity-baseline");
    verdicts.set(snapshot.revision, chartsOnly && verdicts.get(snapshot.revision) !== false);
  }
  return new Set(evidence.observations
    .filter(item => item.evidenceLevel === "L0" && item.excludedReason === "discontinuity-baseline" && verdicts.get(item.revision) === true)
    .map(item => item.revision));
}

export function recentEligibleObservations(observations: GrowthObservation[], chartBaselines: ReadonlySet<string> = new Set()) {
  const continues = (item: GrowthObservation) => item.evidenceLevel === "L1" || chartBaselines.has(item.revision);
  let boundary = -1;
  observations.forEach((item, index) => {
    if (!continues(item) && item.excludedReason && !NON_BARRIER_EXCLUSIONS.has(item.excludedReason)) boundary = index;
  });
  return observations.slice(boundary + 1).filter(continues);
}

export function selectRecentObservationWindow(observations: GrowthObservation[], cursor: BoundaryCursor | null, chartBaselines: ReadonlySet<string> = new Set()): RecentObservationWindow {
  const eligible = recentEligibleObservations(observations, chartBaselines);
  const current = eligible.at(-1) || null;
  if (!current) return { current: null, selected: [], recovered: false, acknowledgeRequired: false };
  const cursorIndex = cursor?.algorithmVersion === GROWTH_RECENT_ALGORITHM_VERSION
    ? eligible.findIndex(item => item.token === cursor.token)
    : -1;
  const recovered = Boolean(cursor && cursorIndex < 0);
  return {
    current,
    selected: !cursor || recovered ? [current] : eligible.slice(cursorIndex + 1),
    recovered,
    acknowledgeRequired: cursor?.token !== current.token
  };
}
