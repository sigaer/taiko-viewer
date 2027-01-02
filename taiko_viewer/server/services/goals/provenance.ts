import type { GoalProvenance } from '../../../utils/goalEvaluation.ts';
import type { DomainScoreSnapshot } from '../../domain/score-read-contract.ts';

type NativeEvidence = { revision: string; contentSha256: string };

/**
 * The score owner verified the full native submission and rebuilt this exact
 * revision. The projected song order and explicit null columns are different
 * from the writer's input, so only the native hash identifies an observation.
 */
export function verifiedGoalProvenance(
  snapshot: Pick<DomainScoreSnapshot, 'current' | 'revision'>,
  account: string,
  evidence: NativeEvidence | null,
): GoalProvenance | null {
  const { current, revision } = snapshot;
  const meta = current._meta;
  if (!evidence || evidence.revision !== revision || !/^[a-f0-9]{64}$/.test(revision)
      || String(current.profile?.userid ?? '') !== account || !meta
      || meta.schema_version !== 2 || meta.full !== true
      || (meta.source !== 'wahlap' && meta.source !== 'hiroba') || meta.source_account !== account
      || meta.imported_via || meta.importedVia || !Array.isArray(meta.merge_topology) || meta.merge_topology.length
      || typeof meta.content_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(meta.content_sha256)
      || meta.content_sha256 !== evidence.contentSha256) return null;

  const stamp = meta.ts;
  if (typeof stamp !== 'string' || !/^\d{8}_\d{6}_\d{6}$/.test(stamp) || typeof meta.synced_at !== 'string') return null;
  const observedAt = `${stamp.slice(0,4)}-${stamp.slice(4,6)}-${stamp.slice(6,8)}T${stamp.slice(9,11)}:${stamp.slice(11,13)}:${stamp.slice(13,15)}.${stamp.slice(16,19)}+08:00`;
  if (!Number.isFinite(Date.parse(observedAt)) || meta.synced_at.slice(0,19) !== observedAt.slice(0,19)) return null;
  return {
    source: meta.source, account, topology: '[]', marker: stamp,
    observedAt: new Date(observedAt).toISOString(), contentHash: evidence.contentSha256,
  };
}
