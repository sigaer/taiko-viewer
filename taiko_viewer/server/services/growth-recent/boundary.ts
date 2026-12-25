import type { GrowthObservation, GrowthScoreEvidence } from "../growth-history/evidence.ts";

const GROWTH_RECENT_ALGORITHM_VERSION = "recent-observation-v1";
type BoundaryCursor = { token: string; algorithmVersion: string; observedAt?: string };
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
export function chartBaselineRevisions(evidence: { snapshots: Pick<GrowthScoreEvidence["snapshots"][number], "revision" | "excludedReason" | "chartExclusions">[]; observations: GrowthObservation[] }): Set<string> {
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

/**
 * Where an acknowledged position sits among the eligible observations, or -1.
 * The token is exact. It also covers the stored bytes of that sync, so it stops
 * matching once those bytes are rewritten without the sync itself changing. The
 * sync is then still identified by its instant, provided no other observation
 * shares that instant.
 */
function acknowledgedIndex(observations: GrowthObservation[], eligible: GrowthObservation[], cursor: BoundaryCursor | null) {
  if (cursor?.algorithmVersion !== GROWTH_RECENT_ALGORITHM_VERSION) return -1;
  const exact = eligible.findIndex(item => item.token === cursor.token);
  const instant = Date.parse(cursor.observedAt || "");
  if (exact >= 0 || !Number.isFinite(instant)) return exact;
  const sameInstant = observations.filter(item => Date.parse(item.observedAt) === instant);
  return sameInstant.length === 1 ? eligible.indexOf(sameInstant[0]) : -1;
}

export function selectRecentObservationWindow(observations: GrowthObservation[], cursor: BoundaryCursor | null, chartBaselines: ReadonlySet<string> = new Set()): RecentObservationWindow {
  const eligible = recentEligibleObservations(observations, chartBaselines);
  const current = eligible.at(-1) || null;
  if (!current) return { current: null, selected: [], recovered: false, acknowledgeRequired: false };
  const cursorIndex = acknowledgedIndex(observations, eligible, cursor);
  const recovered = Boolean(cursor && cursorIndex < 0);
  return {
    current,
    selected: !cursor || recovered ? [current] : eligible.slice(cursorIndex + 1),
    recovered,
    acknowledgeRequired: cursorIndex !== eligible.length - 1
  };
}
