import { serialize, deserialize } from 'node:v8';
import { deflate, inflate } from 'node:zlib';
import { promisify } from 'node:util';
import { emptyLedger, extendLedger, type GrowthSnapshot } from '~/utils/dailyProgress';
import { observationOrder, readGrowthScoreEvidence, type EvidenceCursor, type GrowthObservation } from '../growth-history/evidence';

const compress = promisify(deflate);
const expand = promisify(inflate);
const maxBytes = 64 * 1024 * 1024;
type Baseline = Pick<GrowthSnapshot, 'revision' | 'full' | 'timestamp' | 'chartExclusions' | 'excludedReason'>;
type Checkpoint = {
  cursor: EvidenceCursor;
  ledger: ReturnType<typeof emptyLedger>;
  observations: GrowthObservation[];
  snapshots: Baseline[];
  fromDay: string | null;
  toDay: string | null;
  truncated: boolean;
};

export type ReportState = Checkpoint & { attendance: GrowthSnapshot['songs'] };

// Keep only fields read by the current-score attendance overlay. A current
// snapshot may differ from the last history entry (e.g. after an import).
export function reportState(state: Checkpoint, songs: GrowthSnapshot['songs'], title: Parameters<typeof extendLedger>[2]): ReportState {
  const attendance = songs.map(song => ({
    song_no: song.song_no, level: song.level, song_name: title(song),
    highscore_datetime: song.highscore_datetime, update_datetime: song.update_datetime
  }));
  return { ...state, attendance };
}

export async function encodeCheckpoint(state: ReportState) {
  const data = serialize(state);
  if (data.length > maxBytes) throw Error('Oversize home checkpoint');
  return compress(data, { level: 1 });
}

export async function restore(data: Buffer): Promise<ReportState | undefined> {
  try {
    const raw = await expand(data, { maxOutputLength: maxBytes });
    const state = deserialize(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
    if (state?.cursor?.state instanceof Map && Array.isArray(state.cursor.versions) && state.ledger?.days instanceof Map &&
        Array.isArray(state.snapshots) && Array.isArray(state.observations) &&
        Array.isArray(state.attendance) && typeof state.truncated === 'boolean') return state;
  } catch { /* Discard incompatible or damaged derived data. */ }
}

// Only the previous chart states, day changes and observation boundaries cross
// publications. Full snapshots are released after the fold.
export async function advanceHistory(source: string, title: Parameters<typeof extendLedger>[2], data?: Buffer): Promise<{ state: Checkpoint; filesRead: number }> {
  const prior = data && await restore(data);
  let cursor: EvidenceCursor | undefined;
  let base: Checkpoint | undefined;
  const delta = await readGrowthScoreEvidence(source, {
    previous: prior?.cursor,
    save(next, appended) { cursor = next; if (appended) base = prior; }
  });
  if (!cursor) throw Error('Incomplete home evidence');
  const ledger = base?.ledger ?? emptyLedger();
  if (!extendLedger(ledger, delta.snapshots, title)) {
    // A lexically later import can have an earlier effective observation.
    return advanceHistory(source, title);
  }
  const snapshots = base?.snapshots ?? [];
  for (const { revision, full, timestamp, chartExclusions, excludedReason } of delta.snapshots) {
    snapshots.push({ revision, full, timestamp, chartExclusions, excludedReason });
  }
  const observations = [...(base?.observations ?? []), ...delta.observations].sort(observationOrder);
  const bounds = [base?.fromDay, base?.toDay, delta.fromDay, delta.toDay].filter((day): day is string => !!day).sort();
  return { state: { cursor, ledger, observations, snapshots, truncated: delta.truncated,
    fromDay: bounds[0] ?? null, toDay: bounds.at(-1) ?? null }, filesRead: delta.filesRead };
}
