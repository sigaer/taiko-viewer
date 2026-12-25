import type { GrowthDailyEvent, GrowthDailyProgress, GrowthEventFact } from "../types/player-growth";
import type { LegacyScoreRecord as UserdataSong } from "../server/domain/score-read-contract";
import { legacyScoreReader, legacyCrown, legacyJudgmentTotal, legacyScoreInstant } from "@sakura-taiko/contract";
import { growthCalendarDay } from "./playerGrowth.ts";
import { memoizeGrowthString } from "./growthRequestMemo.ts";

export type GrowthSnapshot = { full: boolean; timestamp: string; songs: UserdataSong[]; revision?: string; source?: string; removed?: string[]; excludedReason?: string | null; chartExclusions?: Record<string, string>; ignoredChartKeys?: string[]; identity?: string; freshChartBaselines?: Record<string, { song: UserdataSong; observedAt: string }> };
const num = legacyScoreReader("viewer-daily-v1");
const key = (s: UserdataSong) => `${s.song_no}:${s.level}`;
const epoch = (v: unknown) => {
  const s = String(v || "");
  return Date.parse(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(s) ? s.replace(" ", "T") + "+08:00" : s);
};
const crown = (s: UserdataSong) => legacyCrown(s, "viewer-daily-v1");
const judgments = (s: UserdataSong) => legacyJudgmentTotal(s, "viewer-daily-v1");
const importance: Record<GrowthEventFact['type'], number> = { df: 100, fc: 90, 'clear-upgrade': 80, 'rank-upgrade': 70, 'score-pb': 60, 'ng-reduced': 50, 'combo-improved': 40, played: 0 };

const dayEpoch = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const daysBetween = (fromDay: string, toDay: string) => {
  const days: string[] = [];
  for (let cursor = dayEpoch(fromDay), end = dayEpoch(toDay); Number.isFinite(cursor) && cursor <= end; cursor += 86_400_000) days.push(new Date(cursor).toISOString().slice(0, 10));
  return days;
};
const normalizedInstant = (value: unknown) => legacyScoreInstant(value, "viewer-daily-v1") || '';

export function deriveProgressForRange(current: UserdataSong[], history: GrowthSnapshot[], fromDay: string, toDay: string, title: (s: UserdataSong) => string, currentRevision = ''): GrowthDailyProgress[] {
  return deriveProgressForCalendarDays(current, history, daysBetween(fromDay, toDay), title, currentRevision);
}

// History is reduced once to per-day chart touches and proven changes.
// A PB on a different day can suppress a play-day crown/rank only when
// that PB day is in the requested range. Keep this dependency until read.
type Change = [GrowthEventFact['type'], number, number, string, string?];
type Touch = { event: GrowthDailyEvent; changes: Change[] };
export type ProgressLedger = {
  state: Map<string, UserdataSong>;
  observed: Map<string, string>;
  bestScores: Map<string, number>;
  everSeen: Set<string>;
  unconfirmed: Set<string>;
  blocked: Map<string, Set<string>>;
  unknownDays: Set<string>;
  days: Map<string, Map<string, Touch>>;
  previousIdentity: string;
  coveredAt: string;
  known: boolean;
  full: boolean;
  hasHistory: boolean;
  through: number | null;
};

export function emptyLedger(): ProgressLedger {
  return {
    state: new Map(), observed: new Map(), bestScores: new Map(), everSeen: new Set(),
    unconfirmed: new Set(), blocked: new Map(), unknownDays: new Set(), days: new Map(),
    previousIdentity: '', coveredAt: '', known: false, full: false, hasHistory: false, through: null
  };
}

function applyChange(chart: GrowthDailyEvent, [type, a, b, instant, unless]: Change, requested: Set<string>) {
  if (unless && requested.has(unless)) return;
  const old = chart.facts.find(f => f.type === type);
  if (old) {
    old.after = type === 'ng-reduced' ? Math.min(old.after!, b) : Math.max(old.after!, b);
    old.delta = old.after! - old.before!;
  } else chart.facts.push({ type, before: a, after: b, delta: b - a });
  chart.importance = Math.max(chart.importance, importance[type]);
  if (instant) chart.factOccurredAt![type] = instant;
}

// A full observation followed by trusted deltas establishes which charts
// were absent at the previous sync. Even an empty delta advances that time.
function firstChartProgress(song: UserdataSong, coveredAt: string, observedAt: string, play: string, score: string) {
  const plays = num(song.stage_cnt);
  if (!observedAt || !play || play > observedAt || !plays || !Number.isSafeInteger(plays)) return;
  if (coveredAt && play <= coveredAt) return;
  const single = plays === 1 && score === play;
  if (!coveredAt && !single) return;
  if (score && (score <= coveredAt || score > play)) return;

  // When every play falls on one Shanghai day, the cumulative crown is
  // conclusive even if a different attempt produced the best score.
  const sameDay = coveredAt && growthCalendarDay(coveredAt) === growthCalendarDay(play);
  const earned = crown(song);
  const rank = num(song.best_score_rank);
  const rankAt = score || (sameDay ? play : '');
  let crownAt = '';
  if (earned !== null && earned >= 0) {
    const count = num(earned === 2 ? song.dondaful_combo_cnt : earned === 1 ? song.full_combo_cnt : song.clear_cnt);
    if (count && Number.isSafeInteger(count) && count <= plays) {
      if (sameDay) crownAt = play;
      else if (score && count === 1) {
        // Across midnight, only a dated result proving the crown can place it.
        const total = judgments(song), combo = num(song.combo_cnt);
        const complete = total !== null && total > 0 && num(song.ng_cnt) === 0 && (combo === null || combo === total);
        if (earned === 0 ? single : complete && (earned !== 2 || num(song.ok_cnt) === 0)) crownAt = score;
      }
    }
  }
  return { earned, crownAt, rank, rankAt };
}

export function deriveProgressForCalendarDays(current: UserdataSong[], history: GrowthSnapshot[], requestedDays: string[], title: (s: UserdataSong) => string, currentRevision = ''): GrowthDailyProgress[] {
  const ledger = emptyLedger();
  extendLedger(ledger, history, title, new Set(requestedDays));
  return readLedger(ledger, current, requestedDays, title, currentRevision);
}

export function extendLedger(ledger: ProgressLedger, history: GrowthSnapshot[], title: (s: UserdataSong) => string, filter?: Set<string>) {
  const calendarDayFor = memoizeGrowthString(growthCalendarDay);
  const epochFor = memoizeGrowthString(epoch);
  const instantFor = memoizeGrowthString(normalizedInstant);
  const { bestScores, everSeen, unconfirmed, blocked: unconfirmedInstants, unknownDays } = ledger;
  let { state, observed, previousIdentity } = ledger;
  const inRange = (day: string) => !!day && (!filter || filter.has(day));
  const visit = (after: UserdataSong, before: UserdataSong | undefined, evidence: GrowthDailyEvent['evidence'], observedBefore: string | undefined, snapshot: GrowthSnapshot, songKey: string, snapshotInstant: string) => {
    const scoreDay = calendarDayFor(after.highscore_datetime);
    const playDay = calendarDayFor(after.update_datetime);
    const blocked = unconfirmedInstants.get(songKey);
    const includeScore = inRange(scoreDay) && !blocked?.has(instantFor(after.highscore_datetime));
    const includePlay = inRange(playDay) && !blocked?.has(instantFor(after.update_datetime));
    if (!includeScore && !includePlay) return;
    const getChart = (day: string) => {
      let byKey = ledger.days.get(day);
      if (!byKey) ledger.days.set(day, byKey = new Map());
      let touch = byKey.get(songKey);
      if (!touch) {
        touch = { event: chartEvent(after, title(after), evidence), changes: [] };
        byKey.set(songKey, touch);
      }
      const chart = touch.event;
      chart.evidence = evidence;
      chart.evidenceRevision = snapshot.revision || snapshot.timestamp || chart.evidenceRevision;
      chart.observedAt = snapshotInstant || chart.observedAt;
      return touch;
    };
    if (includeScore) getChart(scoreDay);
    if (includePlay && (!includeScore || playDay !== scoreDay)) getChart(playDay);
    const add = (day: string, type: GrowthEventFact['type'], a: number | null, b: number | null, occurredAt: unknown, decreased = false, unless?: string) => {
      if (a === null || b === null || (decreased ? b >= a : b <= a)) return;
      getChart(day).changes.push([type, a, b, instantFor(occurredAt), unless]);
    };
    const unplayed = before && num(before.stage_cnt) === 0 && crown(before) === -1 && !num(before.high_score);
    if (before && !unplayed) {
      let bestScoreCrown = false;
      let bestScoreRank = false;
      const aRank = num(before.best_score_rank), bRank = num(after.best_score_rank);
      const rankUp = aRank !== null && bRank !== null && Number.isInteger(aRank) && Number.isInteger(bRank)
        && aRank >= 1 && bRank <= 8 && bRank > aRank;
      const scoreTime = includeScore && after.highscore_datetime !== before.highscore_datetime && epochFor(after.highscore_datetime) > epochFor(before.highscore_datetime);
      const playTime = includePlay && after.update_datetime !== before.update_datetime && epochFor(after.update_datetime) > epochFor(before.update_datetime);
      if (scoreTime) {
        add(scoreDay, 'score-pb', num(before.high_score) === null ? null : bestScores.get(songKey) ?? num(before.high_score), num(after.high_score), after.highscore_datetime);
        // A new best score dates its accompanying score-rank improvement even
        // when the previous trusted snapshot was on an earlier day.
        const aScore = num(before.high_score), bScore = num(after.high_score);
        if (rankUp && aScore !== null && bScore !== null && bScore > (bestScores.get(songKey) ?? aScore)) {
          add(scoreDay, 'rank-upgrade', aRank, bRank, after.highscore_datetime);
          bestScoreRank = true;
        }
        const total = judgments(before);
        if (total !== null && total > 0 && total === judgments(after)) {
          add(scoreDay, 'ng-reduced', num(before.ng_cnt), num(after.ng_cnt), after.highscore_datetime, true);
          add(scoreDay, 'combo-improved', num(before.combo_cnt), num(after.combo_cnt), after.highscore_datetime);
        }
        // The best-score judgments date FC/DF independently of sync cadence
        // and do not depend on the previous record's judgment fields existing.
        const previousCrown = crown(before), nextCrown = crown(after), nextTotal = judgments(after), combo = num(after.combo_cnt);
        if (previousCrown !== null && nextCrown !== null && nextCrown > previousCrown && nextCrown >= 1
            && nextTotal !== null && nextTotal > 0 && num(after.ng_cnt) === 0 && (combo === null || combo === nextTotal)
            && (nextCrown !== 2 || num(after.ok_cnt) === 0)
            && num(before.high_score) !== null && num(after.high_score) !== null
            && num(after.high_score)! > num(before.high_score)!) {
            add(scoreDay, nextCrown === 2 ? 'df' : 'fc', previousCrown, nextCrown, after.highscore_datetime);
            bestScoreCrown = true;
        }
      }
      const previousPlays = num(before.stage_cnt), nextPlays = num(after.stage_cnt);
      const singleNewPlay = previousPlays !== null && nextPlays !== null && Number.isInteger(previousPlays)
        && Number.isInteger(nextPlays) && nextPlays - previousPlays === 1;
      const syncedBeforePlay = ledger.coveredAt && calendarDayFor(ledger.coveredAt) === playDay
        && ledger.coveredAt < instantFor(after.update_datetime) && instantFor(after.update_datetime) <= snapshotInstant;
      if (playTime && (singleNewPlay || syncedBeforePlay || calendarDayFor(before.update_datetime) === playDay
        || (calendarDayFor(observedBefore) === playDay && epochFor(observedBefore) < epochFor(after.update_datetime)))) {
        const a = crown(before), b = crown(after);
        if (a !== null && b !== null && b > a) add(playDay, b === 2 ? 'df' : b === 1 ? 'fc' : 'clear-upgrade', a, b, after.update_datetime, false, bestScoreCrown ? scoreDay : undefined);
        if (rankUp) add(playDay, 'rank-upgrade', aRank, bRank, after.update_datetime, false, bestScoreRank ? scoreDay : undefined);
      }
    } else {
      const play = instantFor(after.update_datetime), score = instantFor(after.highscore_datetime);
      const baseline = ledger.coveredAt || (unplayed ? instantFor(observedBefore) : '');
      const first = firstChartProgress(after, baseline, snapshotInstant, play, score);
      if (!first) return;
      const { earned, crownAt, rank, rankAt } = first;
      if (crownAt && earned !== null && (crownAt === play ? includePlay : includeScore)) {
        add(crownAt === play ? playDay : scoreDay, earned === 2 ? 'df' : earned === 1 ? 'fc' : 'clear-upgrade', -1, earned, crownAt);
      }
      if (rankAt && rank !== null && Number.isInteger(rank) && rank >= 2 && rank <= 8 && (rankAt === play ? includePlay : includeScore)) {
        add(rankAt === play ? playDay : scoreDay, 'rank-upgrade', 1, rank, rankAt);
      }
    }
  };
  const orderedHistory = history.every(snapshot => Number.isFinite(epochFor(snapshot.timestamp)))
    ? [...history].sort((a,b) => epochFor(a.timestamp) - epochFor(b.timestamp)) : history;
  if (ledger.hasHistory && history.length && (ledger.through === null || history.some(s => !Number.isFinite(epochFor(s.timestamp)) || epochFor(s.timestamp) < ledger.through!))) return false;
  for (const snapshot of orderedHistory) {
    ledger.through = (!ledger.hasHistory || ledger.through !== null) && Number.isFinite(epochFor(snapshot.timestamp)) ? epochFor(snapshot.timestamp) : null;
    ledger.hasHistory = true;
    ledger.full ||= snapshot.full;
    ledger.known ||= snapshot.songs.some(row => !!(row.update_datetime || row.highscore_datetime));
    const snapshotInstant = instantFor(snapshot.timestamp);
    const identity = snapshot.identity || snapshot.source || '';
    const identityChanged = Boolean(previousIdentity && identity && previousIdentity !== identity);
    const discontinuity = Boolean(snapshot.excludedReason || identityChanged);
    if (identityChanged) {
      for (const songKey of state.keys()) unconfirmed.add(songKey);
      state = new Map();
      observed = new Map();
      bestScores.clear();
    }
    if (identity) previousIdentity = identity;
    const next = snapshot.full ? new Map<string, UserdataSong>() : new Map(state);
    const nextObserved = snapshot.full ? new Map<string, string>() : new Map(observed);
    for (const song of snapshot.songs) {
      const songKey = key(song);
      const recovered = snapshot.freshChartBaselines?.[songKey];
      const before = recovered?.song || state.get(songKey);
      if (before && snapshot.ignoredChartKeys?.includes(songKey)) {
        next.set(songKey, before);
        if (observed.has(songKey)) nextObserved.set(songKey, observed.get(songKey)!);
        continue;
      }
      const reappeared = !before && everSeen.has(songKey);
      const changed = before && (before.high_score !== song.high_score || before.stage_cnt !== song.stage_cnt || before.update_datetime !== song.update_datetime || before.highscore_datetime !== song.highscore_datetime);
      if (snapshot.chartExclusions?.[songKey]) bestScores.delete(songKey);
      if (discontinuity || snapshot.chartExclusions?.[songKey] || reappeared) {
        unconfirmed.add(songKey);
        const blocked = unconfirmedInstants.get(songKey) || new Set<string>();
        for (const value of [song.update_datetime, song.highscore_datetime]) {
          const instant = instantFor(value);
          if (instant) blocked.add(instant);
          const day = calendarDayFor(value);
          if (day) unknownDays.add(day);
        }
        unconfirmedInstants.set(songKey, blocked);
      }
      else if (before && changed) unconfirmed.delete(songKey);
      // Delta rows are chart records, not field patches: absent evidence stays absent.
      if (!unconfirmed.has(songKey)) visit(song, before, snapshot.full ? 'full-snapshot' : 'delta-snapshot', recovered?.observedAt || observed.get(songKey), snapshot, songKey, snapshotInstant);
      everSeen.add(songKey);
      const score = num(song.high_score);
      if (score !== null) bestScores.set(songKey, Math.max(bestScores.get(songKey) ?? score, score));
      next.set(songKey, song);
      nextObserved.set(songKey, snapshot.timestamp);
    }
    for (const songKey of snapshot.removed || []) {
      next.delete(songKey);
      nextObserved.delete(songKey);
      everSeen.add(songKey);
      unconfirmed.add(songKey);
    }
    if (snapshot.full) for (const songKey of state.keys()) if (!next.has(songKey)) unconfirmed.add(songKey);
    const trusted = !discontinuity && (!snapshot.source || snapshot.source === 'wahlap' || snapshot.source === 'hiroba');
    ledger.coveredAt = trusted && (snapshot.full || ledger.coveredAt) ? snapshotInstant : '';
    state = next;
    observed = nextObserved;
  }
  Object.assign(ledger, { state, observed, previousIdentity });
  return true;
}

function chartEvent(after: UserdataSong, title: string, evidence: GrowthDailyEvent['evidence']): GrowthDailyEvent {
  return { songId: after.song_no, level: after.level, title, evidence, occurredAt: String(after.update_datetime || after.highscore_datetime || ''), importance: 0, facts: [], observedAt: null, factOccurredAt: {} };
}

export function readLedger(ledger: ProgressLedger, current: UserdataSong[], requestedDays: string[], title: (s: UserdataSong) => string, currentRevision = ''): GrowthDailyProgress[] {
  const calendarDays = [...new Set(requestedDays.filter(Boolean))].sort();
  const requested = new Set(calendarDays);
  const { unknownDays } = ledger;
  const chartsByDay = new Map<string, Map<string, GrowthDailyEvent>>();
  for (const day of calendarDays) {
    const charts = new Map<string, GrowthDailyEvent>();
    chartsByDay.set(day, charts);
    for (const [songKey, touch] of ledger.days.get(day) || []) {
      const chart = { ...touch.event, facts: [], factOccurredAt: {} } as GrowthDailyEvent;
      for (const change of touch.changes) applyChange(chart, change, requested);
      charts.set(songKey, chart);
    }
  }
  // Current scores add attendance but never advance the persisted history.
  const dayFor = memoizeGrowthString(growthCalendarDay);
  for (const song of current) {
    const songKey = key(song);
    if (ledger.unconfirmed.has(songKey)) continue;
    const blocked = ledger.blocked.get(songKey);
    for (const value of [song.highscore_datetime, song.update_datetime]) {
      const charts = chartsByDay.get(dayFor(value));
      if (!charts || blocked?.has(normalizedInstant(value))) continue;
      const chart = charts.get(songKey) || chartEvent(song, title(song), 'full-snapshot');
      chart.evidence = 'full-snapshot';
      chart.evidenceRevision = currentRevision || chart.evidenceRevision;
      charts.set(songKey, chart);
    }
  }
  const dataMode = ledger.full ? 'FULL_HISTORY' : current.length || ledger.hasHistory ? 'SNAPSHOT_LIMITED' : 'INSUFFICIENT';
  const known = ledger.known || current.some(s => s.update_datetime || s.highscore_datetime);
  return calendarDays.map(calendarDay => {
    const events = [...chartsByDay.get(calendarDay)!.values()].map(chart => {
      if (!chart.facts.length) {
        chart.facts.push({ type: 'played', before: null, after: null, delta: null });
        const instant = normalizedInstant(chart.occurredAt);
        if (instant) chart.factOccurredAt!.played = instant;
      }
      chart.facts.sort((a, b) => importance[b.type] - importance[a.type] || a.type.localeCompare(b.type));
      return chart;
    }).sort((a, b) => b.importance - a.importance || a.songId - b.songId || a.level - b.level);
    return { calendarDay, dataMode, attendance: events.length ? 'played' as const : unknownDays.has(calendarDay) ? 'unknown' as const : known ? 'not_played' as const : 'unknown' as const, uniqueCharts: unknownDays.has(calendarDay) && !events.length ? null : known || events.length ? events.length : null, events };
  });
}

export function deriveDailyProgress(current: UserdataSong[], history: GrowthSnapshot[], calendarDay: string, title: (s: UserdataSong) => string): GrowthDailyProgress {
  const derived = deriveProgressForRange(current, history, calendarDay, calendarDay, title)[0];
  return dailyHighlights(derived);
}

export function dailyHighlights(derived: GrowthDailyProgress): GrowthDailyProgress {
  const events = derived.events.map(source => {
    const chart: GrowthDailyEvent = { ...source, facts: source.facts.map(fact => ({ ...fact })) };
    if (!chart.facts.length) chart.facts.push({ type: 'played', before: null, after: null, delta: null });
    chart.facts.sort((a, b) => importance[b.type] - importance[a.type]);
    // A later DF subsumes earlier FC/clear headlines on the same chart.
    const crownTypes = ['df', 'fc', 'clear-upgrade'];
    const bestCrown = chart.facts.find(f => crownTypes.includes(f.type));
    chart.facts = chart.facts.filter(f => !crownTypes.includes(f.type) || f === bestCrown).slice(0, 3);
    return chart;
  }).sort((a, b) => b.importance - a.importance || a.songId - b.songId || a.level - b.level).slice(0, 3);
  return { ...derived, events };
}
