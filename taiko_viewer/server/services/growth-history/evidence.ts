import { createHash } from "node:crypto";
import { normalizeScoreSongIds } from "../../domain/catalog-identity.ts";
import { publishedIdentities } from "../../infrastructure/da2/catalog.ts";
import type { GrowthSnapshot } from "~/utils/dailyProgress";
import { growthCalendarDay } from "~/utils/playerGrowth";
import type { LegacyScorePayload as UserdataPayload, LegacyScoreRecord as UserdataSong, ScoreReadPort } from "../../domain/score-read-contract.ts";
import { getDomainScoreReader } from "../taiko-domain/read.ts";
import { withDomainScoreRead, scorePublication } from "../taiko-domain/publication.ts";
import { PublicationUnavailableError } from "../../infrastructure/taiko-publication/client.ts";
import { memoizeGrowthString } from "~/utils/growthRequestMemo";
import { GROWTH_HISTORY_FILE_LIMIT } from "./constants";
import { legacyScoreReader, legacyScoreInstant } from "@sakura-taiko/contract";
import type { GrowthObservation } from "../../../../packages/sakura-taiko-contract/src/index";
import { createPublicationRetention } from "./retention";
export type { GrowthObservation } from "../../../../packages/sakura-taiko-contract/src/index";

export type GrowthScoreEvidence = {
  snapshots: GrowthSnapshot[];
  observations: GrowthObservation[];
  totalFiles: number;
  filesRead: number;
  invalidFiles: number;
  truncated: boolean;
  fromDay: string | null;
  toDay: string | null;
};

export type GrowthObservationExclusion = NonNullable<GrowthObservation["excludedReason"]>;

const isFullPayload = (payload: UserdataPayload) => payload._meta?.full === true || (!payload._meta && Boolean(payload.profile && payload.achievement && Array.isArray(payload.songs)));
const fileTimestamp = (name: string) => {
  const standard = name.match(/^data_(\d{4})-(\d{2})-(\d{2})_(\d{2})_(\d{2})_(\d{2})/);
  if (standard) return `${standard[1]}-${standard[2]}-${standard[3]} ${standard[4]}:${standard[5]}:${standard[6]}`;
  const compact = name.match(/^data_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/);
  return compact ? `${compact[1]}-${compact[2]}-${compact[3]} ${compact[4]}:${compact[5]}:${compact[6]}` : "";
};
const fileOrder = (name: string) => `${fileTimestamp(name).replace(/\D/g, "").padEnd(14, "0")}:${name}`;
const normalizeSource = (value: unknown) => String(value || "unknown").trim().toLowerCase().replaceAll("_", "-");
const viewerWriterSources = ["kinoko-history-current", "manual-score-delete", "web-score-import", "kinoko-import", "manual-create", "manual-rename", "manual-score", "web-account"];
const sourceFromName = (name: string) => viewerWriterSources.find(source => name.includes(`_${source}.json`)) || "";
const normalizedInstant = (value: unknown) => legacyScoreInstant(value, "viewer-evidence-v1") || "";
// The sync writer's legacy ts is a local timestamp, not an ISO date. Keep
// its observation time (including milliseconds) instead of rejecting the batch.
const snapshotTimestamp = (value: unknown) => {
  const text = String(value || "");
  const compact = text.match(/^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})(?:_(\d{1,6}))?$/);
  return compact ? `${compact[1]}-${compact[2]}-${compact[3]}T${compact[4]}:${compact[5]}:${compact[6]}.${(compact[7] || "").padEnd(3, "0").slice(0, 3)}+08:00` : text;
};
const numberValue = legacyScoreReader("viewer-evidence-v1");
const chartKey = (song: UserdataSong) => `${Number(song?.song_no || 0)}:${Number(song?.level || 0)}`;
const topologyIdentity = (meta: Record<string, unknown>) => {
  let raw = meta.merge_topology || meta.mergeTopology || meta.member_ids || meta.memberIds || [];
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const object = raw as Record<string, unknown>;
    raw = object.members || object.ids || Object.keys(object);
  }
  if (typeof raw === 'string') raw = raw.split(',');
  return Array.isArray(raw) ? [...new Set(raw.map(item => String(item).trim()).filter(Boolean))].sort() : [];
};
// Direct field access keeps million-row full histories off dynamic-key hot loops.
const transitionChanged = (before: UserdataSong, after: UserdataSong) =>
  before.high_score !== after.high_score || before.best_score_rank !== after.best_score_rank ||
  before.good_cnt !== after.good_cnt || before.ok_cnt !== after.ok_cnt || before.ng_cnt !== after.ng_cnt ||
  before.combo_cnt !== after.combo_cnt || before.stage_cnt !== after.stage_cnt ||
  before.clear_cnt !== after.clear_cnt || before.full_combo_cnt !== after.full_combo_cnt ||
  before.dondaful_combo_cnt !== after.dondaful_combo_cnt ||
  before.highscore_datetime !== after.highscore_datetime || before.update_datetime !== after.update_datetime;
const regressionFields: Array<keyof UserdataSong> = ["stage_cnt", "high_score", "clear_cnt", "full_combo_cnt", "dondaful_combo_cnt"];
const exclusionFor = (source: string, meta: Record<string, unknown>, filenameSource: string): GrowthObservationExclusion | null => {
  if (meta.imported_via || meta.importedVia || meta.import_marker || meta.importMarker || source.startsWith("kinoko") || filenameSource.startsWith("kinoko")) return "import";
  if (source.startsWith("manual") || filenameSource.startsWith("manual")) return "manual";
  if ([source, filenameSource].some(value => /repair|backfill|migration/.test(value))) return "repair";
  if ([source, filenameSource].some(value => value === "web-account" || value === "web-score-import")) return "content-edit";
  if (source === "sakura-bot-sync") return "dispatcher-transfer";
  return source === "wahlap" || source === "hiroba" ? null : "unknown-source";
};
const observationToken = (observedAt: string, orderKey: string, revision: string) => createHash("sha256").update(`recent-observation-v1\n${observedAt}\n${orderKey}\n${revision}`).digest("hex");

const inFlightEvidence = new Map<string, Promise<GrowthScoreEvidence>>();

/** Prefetch only eight raw files; parsing and provenance replay stay in file order. */
async function* readHistoryFiles(reader: ScoreReadPort, taikoId: string, names: string[]) {
  for (let offset = 0; offset < names.length; offset += 8) {
    const batch = await Promise.all(names.slice(offset, offset + 8).map(async name => {
      try {
        const raw = await reader.readHistory(taikoId, name);
        return { name, raw };
      } catch (error) {
        throw error;
      }
    }));
    for (const file of batch) yield file;
  }
}

export const observationOrder = (left: GrowthObservation, right: GrowthObservation) =>
  left.observedAt.localeCompare(right.observedAt) || left.orderKey.localeCompare(right.orderKey) || left.revision.localeCompare(right.revision);

export type EvidenceCursor = {
  versions: string[];
  state: Map<string, UserdataSong>;
  lastAuthoritativeSource: string;
  lastAuthoritativeIdentity: string;
  pendingChartBaselines: Map<string, GrowthObservationExclusion>;
  chartObservations: Map<string, { at: string; scope: string }>;
  needsAuthoritativeBaseline: boolean;
};

function historyWindow(files: string[]) {
  const allNames = files.filter(name => name.startsWith("data_") && name.endsWith(".json"));
  allNames.sort((left, right) => fileOrder(left).localeCompare(fileOrder(right)));
  return { allNames, window: allNames.slice(-GROWTH_HISTORY_FILE_LIMIT) };
}

// A score lease may have opened just before a new publication reached SQL.
// Verify both the current bytes and the ordered history, including repairs.
export function matchesPublication(source: string, revision: string, cursor: EvidenceCursor, truncated: boolean) {
  const files = scorePublication(source)?.files;
  if (!files || files.current?.sha256 !== revision) return false;
  const names = Object.keys(files).filter(key => key.startsWith("history/")).map(key => key.slice(8));
  const { allNames, window } = historyWindow(names);
  return (allNames.length > window.length) === truncated && window.length === cursor.versions.length &&
    window.every((name, i) => cursor.versions[i] === name + ":" + files["history/" + name].sha256);
}

export async function readGrowthScoreEvidence(taikoId: string, resume?: {
  previous?: EvidenceCursor;
  save: (next: EvidenceCursor, appended: boolean) => void;
}): Promise<GrowthScoreEvidence> {
  return withDomainScoreRead(taikoId, async () => {
    const calendarDayFor = memoizeGrowthString(growthCalendarDay);
    const reader = getDomainScoreReader();
    const { allNames, window } = historyWindow(await reader.listHistory(taikoId));
    const files = resume && scorePublication(taikoId)?.files;
    const versions = files ? window.map(name => name + ':' + files['history/' + name].sha256) : [];
    const previous = files && resume?.previous;
    // Sorted prefix equality catches rewrites, late imports, removals and the
    // moving history limit. A commit number alone does not describe history.
    const cursor = previous && previous.versions.every((version, i) => versions[i] === version) ? previous : undefined;
    const names = window.slice(cursor?.versions.length || 0);
    // Load the catalog once and outside malformed-history handling. A database
    // failure must not turn an entire replay into an apparently empty history.
    const aliases = names.length ? await publishedIdentities() : new Map<number, number>();
    const snapshots: GrowthSnapshot[] = [];
    const observations: GrowthObservation[] = [];
    let state = cursor?.state ?? new Map<string, UserdataSong>();
    let lastAuthoritativeSource = cursor?.lastAuthoritativeSource ?? "";
    let lastAuthoritativeIdentity = cursor?.lastAuthoritativeIdentity ?? "";
    const pendingChartBaselines = cursor?.pendingChartBaselines ?? new Map<string, GrowthObservationExclusion>();
    let chartObservations = cursor?.chartObservations ?? new Map<string, { at: string; scope: string }>();
    let needsAuthoritativeBaseline = cursor?.needsAuthoritativeBaseline ?? false;
    let invalidFiles = 0;
    for await (const { name, raw } of readHistoryFiles(reader, taikoId, names)) {
      try {
        if (raw === null) { invalidFiles += 1; continue; }
        const payload = JSON.parse(raw) as UserdataPayload;
        const normalized = normalizeScoreSongIds(payload, aliases);
        if (!Array.isArray(normalized.songs)) { invalidFiles += 1; continue; }
        const meta = normalized._meta && typeof normalized._meta === "object" ? normalized._meta as Record<string, unknown> : {};
        const timestamp = snapshotTimestamp(meta.observed_at || meta.observedAt || meta.synced_at || meta.ts || fileTimestamp(name));
        const observedAt = normalizedInstant(timestamp);
        const revision = createHash("sha256").update(raw).digest("hex");
        const filenameSource = normalizeSource(sourceFromName(name));
        const declaredWriter = normalizeSource(meta.writer_source);
        const source = declaredWriter !== "unknown" ? declaredWriter : filenameSource !== "unknown" ? filenameSource : normalizeSource(meta.source);
        const writerExclusion = exclusionFor(source, meta, filenameSource);
        const full = isFullPayload(normalized);
        const previousIdentity = lastAuthoritativeIdentity ? JSON.parse(lastAuthoritativeIdentity) as [string, string, string[]] : null;
        const manual = writerExclusion === "manual";
        const hasTopology = ["merge_topology", "mergeTopology", "member_ids", "memberIds"].some(key => key in meta);
        // Writer cause is not an account/source switch. A manual edit may inherit
        // the known authority, but explicit changed account/topology still breaks it.
        const identity = JSON.stringify([
          manual ? lastAuthoritativeSource || source : source,
          meta.source_account || meta.sourceAccount || meta.account_id || normalized.profile?.userid || (manual ? previousIdentity?.[1] : null) || taikoId,
          manual && !hasTopology ? previousIdentity?.[2] || [] : topologyIdentity(meta)
        ]);
        const identityScope = JSON.stringify(JSON.parse(identity).slice(1));
        const localManual = manual && !!lastAuthoritativeIdentity && identity === lastAuthoritativeIdentity;
        let excludedReason: GrowthObservationExclusion | null = localManual ? null : writerExclusion;
        if (!observedAt) excludedReason = "unknown-source";
        if (!excludedReason && lastAuthoritativeIdentity && identity !== lastAuthoritativeIdentity) {
          excludedReason = "source-switch";
          needsAuthoritativeBaseline = !full;
        } else if (!excludedReason && needsAuthoritativeBaseline) {
          excludedReason = "discontinuity-baseline";
          // A manual write cannot establish authoritative recovery, even if full.
          if (full && !manual) needsAuthoritativeBaseline = false;
        }
        if (!manual && (!excludedReason || ["source-switch", "discontinuity-baseline"].includes(excludedReason))) {
          lastAuthoritativeSource = source;
          lastAuthoritativeIdentity = identity;
        }
        // An import/edit is not an authoritative account switch. Delta-only
        // syncs can re-establish each affected chart's baseline independently;
        // requiring a new full export here would suppress real progress forever.
        if (excludedReason && !["source-switch", "discontinuity-baseline"].includes(excludedReason)) {
          if (full) for (const songKey of state.keys()) pendingChartBaselines.set(songKey, excludedReason);
          for (const song of normalized.songs) pendingChartBaselines.set(chartKey(song), excludedReason);
        }
        const chartExclusions: Record<string, GrowthObservationExclusion> = {};
        const ignoredChartKeys: string[] = [];
        const freshChartBaselines: NonNullable<GrowthSnapshot['freshChartBaselines']> = {};
        const eventDaySet = new Set<string>();
        const next = full ? new Map<string, UserdataSong>() : new Map(state);
        const nextObservations = full ? new Map<string, { at: string; scope: string }>() : new Map(chartObservations);
        for (const song of normalized.songs) {
          const songKey = chartKey(song);
          const previous = state.get(songKey);
          const changed = !previous || transitionChanged(previous, song);
          if (localManual && !excludedReason && !changed) ignoredChartKeys.push(songKey);
          if (localManual && changed) {
            chartExclusions[songKey] = "manual";
            pendingChartBaselines.set(songKey, "manual");
          } else if (!excludedReason && !manual) {
            const regressed = previous && changed && regressionFields.some(field => {
              const left = numberValue(previous[field]), right = numberValue(song[field]);
              return left !== null && right !== null && right < left;
            });
            if (pendingChartBaselines.has(songKey)) {
              // History imports/transfers are prior state, never play events.
              // A later authoritative PB can prove a fresh transition itself.
              const priorObservation = chartObservations.get(songKey);
              const priorInstant = normalizedInstant(priorObservation?.at);
              const pbInstant = normalizedInstant(song.highscore_datetime);
              const playInstant = normalizedInstant(song.update_datetime);
              const oldScore = previous && numberValue(previous.high_score), newScore = numberValue(song.high_score);
              const baselineCause = pendingChartBaselines.get(songKey);
              const freshImportedPb = ["import", "content-edit", "dispatcher-transfer", "unknown-source"].includes(baselineCause!) && !regressed
                && priorObservation?.scope === identityScope
                && oldScore !== null && oldScore !== undefined && newScore !== null && newScore > oldScore
                && priorInstant && pbInstant > priorInstant && playInstant >= pbInstant && observedAt >= playInstant;
              if (!freshImportedPb) chartExclusions[songKey] = "discontinuity-baseline";
              else freshChartBaselines[songKey] = { song: previous!, observedAt: priorInstant };
              pendingChartBaselines.delete(songKey);
            } else if (regressed) {
              chartExclusions[songKey] = "counter-regression";
              pendingChartBaselines.set(songKey, "counter-regression");
            }
          }
          // A sync may consist entirely of newly played charts. Include their
          // days so Recent can select the same proven crowns as Weekly.
          if (changed && (previous || (previousIdentity && !excludedReason && !manual))) {
            const playDay = calendarDayFor(song.update_datetime), scoreDay = calendarDayFor(song.highscore_datetime);
            if (playDay) eventDaySet.add(playDay);
            if (scoreDay) eventDaySet.add(scoreDay);
          }
          next.set(songKey, song);
          nextObservations.set(songKey, { at: observedAt, scope: identityScope });
        }
        const eventDays = [...eventDaySet].sort();
        const observationExclusion = excludedReason || writerExclusion || Object.values(chartExclusions)[0] || null;
        const removed = (normalized as UserdataPayload & { songs_removed?: unknown[] }).songs_removed;
        if (Array.isArray(removed)) {
          for (const item of removed) {
            const removedKey = Array.isArray(item) ? `${item[0]}:${item[1]}` : String(item);
            next.delete(removedKey);
            nextObservations.delete(removedKey);
          }
        }
        state = next;
        chartObservations = nextObservations;
        const orderKey = fileOrder(name);
        snapshots.push({
          freshChartBaselines,
          full,
          timestamp,
          songs: normalized.songs,
          revision,
          source,
          removed: Array.isArray(removed) ? removed.map(item => Array.isArray(item) ? `${item[0]}:${item[1]}` : String(item)) : [],
          excludedReason, chartExclusions, ignoredChartKeys,
          // Transport/unknown writer labels must not reset the last authority.
          identity: lastAuthoritativeIdentity || identity
        });
        const declaredContentRevision = String(meta.content_sha256 || meta.contentRevision || meta.content_revision || meta.revision || "");
        const contentRevision = /^[a-f0-9]{64}$/i.test(declaredContentRevision) ? declaredContentRevision.toLowerCase() : null;
        observations.push({ token: observationToken(observedAt, orderKey, revision), orderKey, revision, contentRevision, observedAt, source, eventDays, evidenceLevel: observationExclusion ? "L0" : "L1", excludedReason: observationExclusion });
      } catch {
        invalidFiles += 1;
      }
    }
    if (files && !invalidFiles) resume?.save({
      versions, state, lastAuthoritativeSource, lastAuthoritativeIdentity,
      pendingChartBaselines, chartObservations, needsAuthoritativeBaseline
    }, !!cursor);
    const days = snapshots.map(snapshot => calendarDayFor(snapshot.timestamp)).filter(Boolean).sort();
    observations.sort(observationOrder);
    return {
      snapshots,
      observations,
      totalFiles: allNames.length,
      filesRead: names.length,
      invalidFiles,
      truncated: allNames.length > window.length,
      fromDay: days[0] || null,
      toDay: days.at(-1) || null
    };
  });
}

// One visit to the signed-in home replays the same history three times: for the
// overview, for the recent changes, and again to acknowledge what was shown.
// A publication is immutable, so its replay is kept for a moment. It is handed
// out only inside the caller's own score lease for the same account, like the
// in-flight sharing above; a long history is not worth pinning in memory.
const RETAINED_EVIDENCE_RECORDS = 60_000;
const retainedEvidence = createPublicationRetention<GrowthScoreEvidence>({ ttlMs: 30_000, limit: 4 });
const retainable = (evidence: GrowthScoreEvidence) => !evidence.invalidFiles
  && evidence.snapshots.reduce((total, snapshot) => total + snapshot.songs.length, 0) <= RETAINED_EVIDENCE_RECORDS;

export function loadGrowthScoreEvidence(taikoId: string): Promise<GrowthScoreEvidence> {
  return withDomainScoreRead(taikoId, async () => {
    const commit = scorePublication(taikoId)?.commitId;
    const key = `${taikoId}:${commit || "legacy"}`;
    const retained = commit ? retainedEvidence.get(key) : undefined;
    if (retained) return retained;
    const existing = inFlightEvidence.get(key);
    if (existing) return existing;
    const pending = readGrowthScoreEvidence(taikoId).then(evidence => {
      if (commit && retainable(evidence)) retainedEvidence.set(key, evidence);
      return evidence;
    }).finally(() => {
      if (inFlightEvidence.get(key) === pending) inFlightEvidence.delete(key);
    });
    inFlightEvidence.set(key, pending);
    return pending;
  });
}

/** Metadata validation is local to a request; no retained account/history cache.
 * ctimeNs also detects same-size rewrites with restored mtime. This preserves the
 * legacy per-file validation before adoption. Adopted sources use their single
 * captured publication; the caller keeps its kernel lease throughout replay.
 */
async function historyVersion(taikoId: string): Promise<string | null> {
  try {
    const reader = getDomainScoreReader();
    const directoryBefore = await reader.historyDirectoryVersion(taikoId);
    const { allNames, window: names } = historyWindow(await reader.listHistory(taikoId));
    const versions: string[] = new Array(names.length);
    let cursor = 0;
    // Fixed pool, at most eight stat operations in flight, at most 2,000 files.
    const results = await Promise.allSettled(Array.from({ length: Math.min(8, names.length) }, async () => {
      while (cursor < names.length) {
        const index = cursor++;
        versions[index] = await reader.historyFileVersion(taikoId, names[index]);
      }
    }));
    for (const result of results) {
      if (result.status === "rejected" && result.reason instanceof PublicationUnavailableError) throw result.reason;
    }
    if (results.some(result => result.status === "rejected")) return null;
    const directoryAfter = await reader.historyDirectoryVersion(taikoId);
    if (directoryBefore !== directoryAfter) return null;
    return createHash("sha256").update(`${directoryAfter}\n${allNames.length}\n${versions.join("\n")}`).digest("hex");
  } catch (error) {
    throw error;
  }
}

/** Reuse settled evidence only after checking the files again at the next call. */
export function createGrowthScoreEvidenceRequest(taikoId: string): typeof loadGrowthScoreEvidence {
  let retained: GrowthScoreEvidence | undefined;
  let retainedVersion: string | null = null;
  let pending: Promise<GrowthScoreEvidence> | undefined;
  return requestedId => {
    if (requestedId !== taikoId) return loadGrowthScoreEvidence(requestedId);
    if (!pending) {
      pending = withDomainScoreRead(taikoId, async () => {
        const before = await historyVersion(taikoId);
        if (retained && before !== null && before === retainedVersion) return retained;
        retained = undefined;
        retainedVersion = null;
        // A reload must not join an older global in-flight read after a change.
        const evidence = await readGrowthScoreEvidence(taikoId);
        const after = await historyVersion(taikoId);
        if (before !== null && before === after && evidence.invalidFiles === 0) {
          retained = evidence;
          retainedVersion = after;
        }
        return evidence;
      }).finally(() => { pending = undefined; });
    }
    return pending;
  };
}
