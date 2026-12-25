import { getDomainScoreReader } from "../taiko-domain/read.ts";
import { assertBindingIdentity, captureBindingIdentity } from "../../internal/account/binding-identity";
import { withDomainScoreRead } from "../taiko-domain/publication.ts";
import { performance } from "node:perf_hooks";
import { createError } from "h3";
import type { GrowthCoverageState, GrowthHistoryResponse } from "~/types/player-growth";
import { productStore } from "~/server/utils/account-db";
import { getCurrentBindingRow } from "~/server/internal/account/shared";
import { readGoalSnapshot } from "~/server/services/goals/snapshot";
import { getSongCatalog } from "~/server/services/content/songs";
import type { GrowthReport, readReport } from "../home-projection/service";
import { daysBetween, readLedger, deriveProgressForRange } from "~/utils/dailyProgress";
import { projectScoreFacts, sortGrowthFacts } from "~/utils/growthHistory";
import { growthCalendarDay } from "~/utils/playerGrowth";
import { canonicalGrowthProjection } from "~/utils/canonicalGrowth.ts";
import { loadGrowthScoreEvidence } from "./evidence";
import { loadGoalFacts } from "./goals";
import { readGrowthMeasurements } from "./measurements";
import { readDailyAbilityArchive, mergeWeeklyAbilityMeasurements } from "./daily-archive";
import { GROWTH_HISTORY_TIMEZONE } from "./constants";
import { GROWTH_HISTORY_MAX_DAYS, type GrowthHistoryRange } from "./range";

type CoverageEvidence = Pick<GrowthReport["state"], "snapshots" | "fromDay" | "toDay" | "truncated"> & { invalidFiles: number };
const scoreCoverage = (manual: boolean, fromDay: string, evidence: CoverageEvidence): GrowthCoverageState => {
  if (manual || !evidence.snapshots.length) return "unknown";
  if (evidence.truncated) return "truncated";
  const baseline = evidence.snapshots.some(snapshot => {
    const day = growthCalendarDay(snapshot.timestamp);
    return snapshot.full && Boolean(day) && day <= fromDay;
  });
  return baseline && evidence.invalidFiles === 0 ? "complete" : "partial";
};

type HistoryOptions = {
  includeMeasurements?: boolean;
  includeDailyAbilityArchive?: boolean;
  loadScoreEvidence?: typeof loadGrowthScoreEvidence;
  projection?: GrowthReport | null;
  readProjection?: typeof readReport;
};

async function scoreDays(source: string, range: GrowthHistoryRange, load: typeof loadGrowthScoreEvidence, report?: GrowthReport | null) {
  if (report) {
    const { ledger, attendance, snapshots, truncated, fromDay, toDay } = report.state;
    const days = readLedger(ledger, attendance, daysBetween(range.from, range.to), song => song.song_name!, report.overview.scoreRevision);
    return { days, evidence: { snapshots, truncated, fromDay, toDay, filesRead: 0, invalidFiles: 0 } };
  }
  const [evidence, current, catalog] = await Promise.all([load(source), readGoalSnapshot(source), getSongCatalog()]);
  const titles = new Map(catalog.map(song => [Number(song.id), song.song_name]));
  const days = deriveProgressForRange(current.current.songs || [], evidence.snapshots, range.from, range.to,
    song => titles.get(Number(song.song_no)) || song.song_name || `#${song.song_no}`, current.revision);
  return { days, evidence };
}

export async function getGrowthHistory(userId: number, range: GrowthHistoryRange, options: HistoryOptions = {}): Promise<GrowthHistoryResponse> {
  const startedAt = performance.now();
  const binding = await getCurrentBindingRow(userId);
  if (!binding) throw createError({ statusCode: 400, statusMessage: "请先绑定鼓众 ID" });
  const expected = captureBindingIdentity(binding);
  return withDomainScoreRead(binding.taiko_id, async () => {
    assertBindingIdentity(expected, await getCurrentBindingRow(userId));
    const manual = binding.source === "manual";
    // A bound source that has never synced has no score object: both the history
    // version and the current read would throw ENOENT. Answer like Overview does.
    if (!manual && !await getDomainScoreReader().currentExists(binding.taiko_id)) throw createError({ statusCode: 404, statusMessage: "未找到本地成绩数据，请先在「多端同步」更新数据" });
    const projection = options.readProjection ? await options.readProjection(userId, binding, "history") : options.projection;
    if (projection) {
      if (projection.user !== userId) throw createError({ statusCode: 409, statusMessage: "profile-changed" });
      assertBindingIdentity(expected, projection.binding);
    }
    const db = productStore();
    const measurementPromise = options.includeMeasurements === false
      ? Promise.resolve([])
      : Promise.all([
        readGrowthMeasurements(db, userId, Number(binding.id), range.fromUtc, range.toExclusiveUtc),
        options.includeDailyAbilityArchive
          ? readDailyAbilityArchive(getDomainScoreReader(), binding.taiko_id, userId, Number(binding.id), range.from, range.to)
          : Promise.resolve([])
      ]).then(([stored, archive]) => options.includeDailyAbilityArchive
        ? mergeWeeklyAbilityMeasurements(stored, archive, growthCalendarDay(new Date())) : stored);
    const goalPromise = loadGoalFacts(db, userId, Number(binding.id), range.fromUtc, range.toExclusiveUtc);
    const replayStartedAt = performance.now();
    const scores = manual
      ? { days: [], evidence: { snapshots: [], filesRead: 0, invalidFiles: 0, truncated: false, fromDay: null, toDay: null } }
      : scoreDays(binding.taiko_id, range, options.loadScoreEvidence || loadGrowthScoreEvidence, projection);
    const [measurements, goalFacts, { days, evidence }] = await Promise.all([measurementPromise, goalPromise, scores]);
    const scoreFacts = manual ? [] : projectScoreFacts(userId, Number(binding.id), days);
    const { facts } = canonicalGrowthProjection(String(userId), String(binding.id), sortGrowthFacts([...scoreFacts, ...goalFacts]));
    const coverage = {
      scoreHistoryFrom: evidence.fromDay,
      scoreHistoryTo: evidence.toDay,
      scoreHistoryState: scoreCoverage(manual, range.from, evidence),
      measurementFrom: measurements[0]?.capturedAt || null,
      measurementTo: measurements.at(-1)?.capturedAt || null,
      measurementState: measurements.length ? "partial" as const : "unknown" as const
    };
    console.info("[growth-history] replay", {
      via: manual ? "manual" : projection ? "projection" : "replay",
      rangeDays: range.days,
      durationMs: Math.round(performance.now() - replayStartedAt),
      totalDurationMs: Math.round(performance.now() - startedAt),
      snapshotsRead: projection ? 0 : evidence.snapshots.length,
      filesRead: evidence.filesRead,
      factsEmitted: facts.length,
      measurementsReturned: measurements.length,
      coverageState: coverage.scoreHistoryState
    });
    assertBindingIdentity(expected, await getCurrentBindingRow(userId));
    return {
      profileId: String(binding.id),
      range: { from: range.from, to: range.to, timezone: GROWTH_HISTORY_TIMEZONE, maxDays: GROWTH_HISTORY_MAX_DAYS },
      facts,
      measurements,
      coverage
    };
  });

}
