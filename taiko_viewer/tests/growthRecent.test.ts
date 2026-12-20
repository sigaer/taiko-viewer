import test from "node:test";
import assert from "node:assert/strict";
import type { GrowthObservation } from "../server/services/growth-history/evidence.ts";
import { chartBaselineRevisions, recentEligibleObservations, selectRecentObservationWindow } from "../server/services/growth-recent/boundary.ts";
import { GROWTH_RECENT_ALGORITHM_VERSION, type RecentCursor } from "../server/services/growth-recent/store.ts";
import { GROWTH_RECENT_CURSOR_TABLE_SQL } from "../scripts/mysql/growth-recent/schema.ts";
import { readFileSync } from "node:fs";
import { deriveProgressForCalendarDays } from "../utils/dailyProgress.ts";
import { projectScoreFacts } from "../utils/growthHistory.ts";

const observation = (token: string, level: "L0" | "L1" = "L1", excludedReason: GrowthObservation["excludedReason"] = level === "L1" ? null : "import"): GrowthObservation => ({
  token: token.repeat(64),
  orderKey: token,
  revision: token.repeat(64),
  contentRevision: null,
  observedAt: `2026-09-2${token === "a" ? 0 : token === "b" ? 1 : 2}T02:00:00.000Z`,
  source: level === "L1" ? "wahlap" : excludedReason === "dispatcher-transfer" ? "sakura-bot-sync" : "kinoko-import",
  eventDays: ["2026-09-20"],
  evidenceLevel: level,
  excludedReason
});
const cursor = (item: GrowthObservation, version = GROWTH_RECENT_ALGORITHM_VERSION): RecentCursor => ({ userId: 1, bindingId: 2, token: item.token, observationRevision: item.revision, observedAt: item.observedAt, algorithmVersion: version });

test("first visit presents only the latest eligible observation", () => {
  const [a, excluded, b] = [observation("a"), observation("c", "L0", "dispatcher-transfer"), observation("b")];
  const result = selectRecentObservationWindow([a, excluded, b], null);
  assert.equal(result.current?.token, b.token);
  assert.deepEqual(result.selected.map(item => item.token), [b.token]);
  assert.equal(result.acknowledgeRequired, true);
  assert.equal(result.recovered, false);
});

test("a disruptive L0 boundary hides older observations until a new authoritative chain exists", () => {
  const before = observation("a");
  const imported = observation("b", "L0", "import");
  const baseline = observation("c", "L0", "discontinuity-baseline");
  assert.equal(selectRecentObservationWindow([before, imported, baseline], null).current, null);
  const after = observation("d");
  assert.deepEqual(selectRecentObservationWindow([before, imported, baseline, after], null).selected.map(item => item.token), [after.token]);
});

test("a sync that only re-baselines some charts continues the chain", () => {
  // Three authoritative syncs. The second touches a chart whose previous record
  // came from an untrusted writer, so that chart starts over; the sync is still
  // this account's next play record.
  const [first, rebaseline, last] = [observation("a"), observation("b", "L0", "discontinuity-baseline"), observation("c")];
  const snapshot = (item: GrowthObservation, extra: Record<string, unknown> = {}) => ({ full: false, timestamp: item.observedAt, songs: [], revision: item.revision, excludedReason: null, chartExclusions: {}, ...extra });
  const evidence = { observations: [first, rebaseline, last], snapshots: [snapshot(first), snapshot(rebaseline, { chartExclusions: { "1:4": "discontinuity-baseline", "2:4": "discontinuity-baseline" } }), snapshot(last)] };
  const chartBaselines = chartBaselineRevisions(evidence);
  assert.deepEqual([...chartBaselines], [rebaseline.revision]);

  // Before: the sync was a barrier, so the stored position looked lost.
  assert.equal(selectRecentObservationWindow(evidence.observations, cursor(first)).recovered, true);
  const window = selectRecentObservationWindow(evidence.observations, cursor(first), chartBaselines);
  assert.equal(window.recovered, false);
  assert.deepEqual(window.selected.map(item => item.token), [rebaseline.token, last.token]);
  // It can itself be the latest sync and the acknowledged position.
  const latest = selectRecentObservationWindow([first, rebaseline], cursor(first), chartBaselines);
  assert.equal(latest.current?.token, rebaseline.token);
  assert.deepEqual(recentEligibleObservations([first, rebaseline], chartBaselines).map(item => item.token), [first.token, rebaseline.token]);
  assert.equal(selectRecentObservationWindow([first, rebaseline, last], cursor(rebaseline), chartBaselines).recovered, false);
});

test("only a chart-level baseline is relaxed", () => {
  const item = observation("b", "L0", "discontinuity-baseline");
  const snapshot = (extra: Record<string, unknown>) => ({ full: false, timestamp: item.observedAt, songs: [], revision: item.revision, excludedReason: null, chartExclusions: {}, ...extra });
  const relaxed = (extra: Record<string, unknown>, reported = item) => chartBaselineRevisions({ observations: [reported], snapshots: [snapshot(extra)] }).size;
  assert.equal(relaxed({ chartExclusions: { "1:4": "discontinuity-baseline" } }), 1);
  // The whole sync is a new baseline after a source switch.
  assert.equal(relaxed({ excludedReason: "discontinuity-baseline", chartExclusions: { "1:4": "discontinuity-baseline" } }), 0);
  // A counter that went backwards is not a routine baseline.
  assert.equal(relaxed({ chartExclusions: { "1:4": "discontinuity-baseline", "2:4": "counter-regression" } }), 0);
  assert.equal(relaxed({ chartExclusions: { "1:4": "counter-regression" } }, observation("b", "L0", "counter-regression")), 0);
  assert.equal(relaxed({ chartExclusions: {} }), 0);
  // Two files with identical bytes share a revision; both must qualify.
  assert.equal(chartBaselineRevisions({ observations: [item], snapshots: [snapshot({ chartExclusions: { "1:4": "discontinuity-baseline" } }), snapshot({ excludedReason: "import" })] }).size, 0);
  // An import stays a barrier.
  const imported = observation("c", "L0", "import");
  assert.equal(selectRecentObservationWindow([observation("a"), imported], null, new Set([item.revision])).current, null);
});

test("cursor selects strictly newer eligible observations and caught-up is empty", () => {
  const items = [observation("a"), observation("b"), observation("c")];
  assert.deepEqual(selectRecentObservationWindow(items, cursor(items[0])).selected.map(item => item.token), [items[1].token, items[2].token]);
  const caughtUp = selectRecentObservationWindow(items, cursor(items[2]));
  assert.deepEqual(caughtUp.selected, []);
  assert.equal(caughtUp.acknowledgeRequired, false);
});

test("missing or version-stale cursor recovers to latest observation without replaying a backlog", () => {
  const items = [observation("a"), observation("b")];
  for (const stale of [cursor(observation("c")), cursor(items[0], "old-version")]) {
    const result = selectRecentObservationWindow(items, stale);
    assert.equal(result.recovered, true);
    assert.deepEqual(result.selected.map(item => item.token), [items[1].token]);
  }
});

test("a position whose stored bytes were rewritten is found again by its sync instant", () => {
  const items = [observation("a"), observation("b"), observation("c")];
  // Same sync and instant, different token: what a rewrite of the stored file leaves behind.
  const rewritten = (item: GrowthObservation) => ({ ...cursor(item), token: "f".repeat(64), observationRevision: "e".repeat(64) });
  const behind = selectRecentObservationWindow(items, rewritten(items[0]));
  assert.equal(behind.recovered, false);
  assert.deepEqual(behind.selected.map(item => item.token), [items[1].token, items[2].token]);
  assert.equal(behind.acknowledgeRequired, true);
  const latest = selectRecentObservationWindow(items, rewritten(items[2]));
  assert.equal(latest.recovered, false);
  assert.deepEqual(latest.selected, []);
  assert.equal(latest.acknowledgeRequired, false);
  // The stored instant is compared as an instant, not as text.
  assert.equal(selectRecentObservationWindow(items, { ...rewritten(items[0]), observedAt: "2026-09-20T10:00:00+08:00" }).recovered, false);
});

test("the sync instant only stands in for the token when it names one eligible observation", () => {
  const [a, b, c] = [observation("a"), observation("b"), observation("c")];
  const stale = (item: GrowthObservation, extra: Partial<RecentCursor> = {}) => ({ ...cursor(item), token: "f".repeat(64), ...extra });
  const latestOnly = (result: ReturnType<typeof selectRecentObservationWindow>) => {
    assert.equal(result.recovered, true);
    assert.deepEqual(result.selected.map(item => item.token), [c.token]);
    assert.equal(result.acknowledgeRequired, true);
  };
  // Two observations share the instant: neither is known to be the acknowledged one.
  latestOnly(selectRecentObservationWindow([a, { ...b, observedAt: a.observedAt }, c], stale(a)));
  // The acknowledged sync is behind a later barrier.
  latestOnly(selectRecentObservationWindow([a, observation("b", "L0", "import"), c], stale(a)));
  // The acknowledged sync itself no longer counts.
  latestOnly(selectRecentObservationWindow([a, { ...b, evidenceLevel: "L0", excludedReason: "dispatcher-transfer" }, c], stale(b)));
  // No such instant, no instant at all, or a position written by another algorithm.
  latestOnly(selectRecentObservationWindow([a, b, c], stale(a, { observedAt: "2026-09-19T02:00:00.000Z" })));
  latestOnly(selectRecentObservationWindow([a, b, c], stale(a, { observedAt: "" })));
  latestOnly(selectRecentObservationWindow([a, b, c], stale(a, { algorithmVersion: "old-version" })));
});

test("cursor schema is per-binding, binary-tokened and deliberately has no foreign keys", () => {
  assert.match(GROWTH_RECENT_CURSOR_TABLE_SQL, /PRIMARY KEY \(binding_id\)/);
  assert.match(GROWTH_RECENT_CURSOR_TABLE_SQL, /cursor_token CHAR\(64\).*ascii_bin/);
  assert.doesNotMatch(GROWTH_RECENT_CURSOR_TABLE_SQL, /FOREIGN KEY|REFERENCES/i);
});

test("the newest sync's progress stays attributed to that sync when it is stored as a delta", () => {
  const before = { song_no: 100, level: 4, high_score: 900000, good_cnt: 500, ok_cnt: 20, ng_cnt: 8, combo_cnt: 300, stage_cnt: 1, clear_cnt: 1, full_combo_cnt: 0, dondaful_combo_cnt: 0, best_score_rank: 5, update_datetime: "2026-09-20 10:00:00", highscore_datetime: "2026-09-20 10:00:00" };
  const after = { ...before, high_score: 920000, stage_cnt: 2, best_score_rank: 6, update_datetime: "2026-09-21 11:00:00", highscore_datetime: "2026-09-21 11:00:00" };
  const untouched = { ...before, song_no: 200 };
  // A full baseline, then a sync that stores only the chart that changed. The
  // current scores are their merge and are never byte-identical to the delta.
  const history = [
    { full: true, timestamp: "2026-09-20T12:00:00+08:00", songs: [before, untouched], revision: "baseline-sync", source: "wahlap" },
    { full: false, timestamp: "2026-09-21T12:00:00+08:00", songs: [after], revision: "delta-sync", source: "wahlap" }
  ];
  const current = [after, untouched];
  const revisions = (currentRevision?: string) => projectScoreFacts(1, 1, deriveProgressForCalendarDays(current, history, ["2026-09-21"], song => `#${song.song_no}`, currentRevision))
    .filter(fact => fact.type === "score-pb").map(fact => [fact.after, fact.evidence.sourceRevision]);
  // Recent matches facts to the syncs being shown by this revision.
  assert.deepEqual(revisions(), [[920000, "delta-sync"]]);
  // With a current revision the same fact is relabelled, which is why Recent passes none.
  assert.deepEqual(revisions("current-scores"), [[920000, "current-scores"]]);
  const service = readFileSync(new URL("../server/services/growth-recent/service.ts", import.meta.url), "utf8");
  assert.match(service, /deriveProgressForCalendarDays\(current\.current\.songs \|\| \[\], evidence\.snapshots, eventDays, song => [^\n]+`#\$\{song\.song_no\}`\)\n/);
  assert.match(service, /revisions\.has\(fact\.evidence\.sourceRevision\)/);
});
