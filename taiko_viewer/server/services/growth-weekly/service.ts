import { performance } from "node:perf_hooks";
import { createError } from "h3";
import type { WeeklyGrowthResponse } from "../../../types/player-growth.ts";
import { assertBindingIdentity } from "../../internal/account/binding-identity";
import { getCurrentBindingRow } from "../../internal/account/shared.ts";
import { withDomainScoreRead, scorePublication } from "../taiko-domain/publication.ts";
import { readReport } from "../home-projection/service.ts";
import { getPlayerGrowthOverview } from "../account/growth.ts";
import { getGrowthHistory } from "../growth-history/service.ts";
import { createGrowthScoreEvidenceRequest, loadGrowthScoreEvidence } from "../growth-history/evidence.ts";
import { measurementFocus } from "../growth-history/measurements.ts";
import type { WeeklyGrowthWindow } from "./range.ts";
import { buildWeeklyGrowthRecap } from "./composer.ts";

export async function getWeeklyGrowthRecap(userId: number, window: WeeklyGrowthWindow): Promise<WeeklyGrowthResponse> {
  const startedAt = performance.now();
  const binding = await getCurrentBindingRow(userId);
  if (!binding) throw createError({ statusCode: 400, statusMessage: "请先绑定鼓众 ID" });
  // Keep one publication for the projected report and the raw fallback alike.
  return withDomainScoreRead(binding.taiko_id, async () => {
    assertBindingIdentity(binding, await getCurrentBindingRow(userId));
    // A source without a publication manifest has no history files to share
    // and no directory version to validate against.
    const loadScoreEvidence = scorePublication(binding.taiko_id)
      ? createGrowthScoreEvidenceRequest(binding.taiko_id)
      : loadGrowthScoreEvidence;
    const overviewStartedAt = performance.now();
    const projection = await readReport(userId, binding, "visit");
    const overview = projection?.overview ?? await getPlayerGrowthOverview(userId, { loadScoreEvidence }).catch(error => {
      console.error("[growth-weekly] current Growth unavailable", { error: error instanceof Error ? error.message : String(error) });
      return null;
    });
    const overviewDurationMs = performance.now() - overviewStartedAt;
    const historyStartedAt = performance.now();
    const history = await getGrowthHistory(userId, window, { includeDailyAbilityArchive: true, loadScoreEvidence, projection });
    assertBindingIdentity(binding, await getCurrentBindingRow(userId));
    const historyDurationMs = performance.now() - historyStartedAt;
    const composeStartedAt = performance.now();
    const currentNextAction = overview ? {
      focus: measurementFocus(overview.playerState),
      todayPlan: overview.todayPlan
    } : null;
    const recap = buildWeeklyGrowthRecap(history, { from: window.from, to: window.to, isCompleteWeek: window.isCompleteWeek }, currentNextAction);
    console.info("[growth-weekly] compose", {
      weekDays: window.days,
      via: projection ? "projection" : "replay",
      overviewDurationMs: Math.round(overviewDurationMs),
      historyDurationMs: Math.round(historyDurationMs),
      composeDurationMs: Math.round(performance.now() - composeStartedAt),
      totalDurationMs: Math.round(performance.now() - startedAt),
      factCount: history.facts.length,
      measurementCount: history.measurements.length,
      highlightCount: recap.highlights.length,
      theme: recap.theme.type,
      coverageState: recap.coverage.scoreHistoryState
    });
    return recap;
  });
}
