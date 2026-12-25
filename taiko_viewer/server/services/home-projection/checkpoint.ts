import { serialize, deserialize } from 'node:v8';
import { deflate, inflate } from 'node:zlib';
import { promisify } from 'node:util';
import { emptyLedger, extendLedger, type GrowthSnapshot } from '~/utils/dailyProgress';
import { observationOrder, readGrowthScoreEvidence, type EvidenceCursor, type GrowthObservation } from '../growth-history/evidence';

const compress = promisify(deflate);
const expand = promisify(inflate);
const maxBytes = 64 * 1024 * 1024;
type Baseline = Pick<GrowthSnapshot, 'revision' | 'chartExclusions' | 'excludedReason'>;
type Checkpoint = {
  cursor: EvidenceCursor;
  ledger: ReturnType<typeof emptyLedger>;
  observations: GrowthObservation[];
  snapshots: Baseline[];
};

export async function encodeCheckpoint(state: Checkpoint) {
  const data = serialize(state);
  if (data.length > maxBytes) throw Error('Oversize home checkpoint');
  return compress(data, { level: 1 });
}

async function restore(data: Buffer): Promise<Checkpoint | undefined> {
  try {
    const raw = await expand(data, { maxOutputLength: maxBytes });
    const state = deserialize(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
    if (state?.cursor?.state instanceof Map && state.ledger?.days instanceof Map) return state;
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
  for (const { revision, chartExclusions, excludedReason } of delta.snapshots) {
    snapshots.push({ revision, chartExclusions, excludedReason });
  }
  const observations = [...(base?.observations ?? []), ...delta.observations].sort(observationOrder);
  return { state: { cursor, ledger, observations, snapshots }, filesRead: delta.filesRead };
}
