import { verifiedGoalProvenance } from './provenance';
import { getDomainScoreReader, readCurrentWithEvidence } from '../taiko-domain/read.ts';

export async function readGoalSnapshot(taikoId: string, verifyProvenance = false) {
  const snapshot = verifyProvenance
    ? await readCurrentWithEvidence(taikoId)
    : { ...await getDomainScoreReader().readCurrent(taikoId), evidence: null };
  const { current, revision, capturedAt } = snapshot;
  const provenance = verifiedGoalProvenance(snapshot, taikoId, snapshot.evidence);
  return { current, provenance, revision, capturedAt };
}
