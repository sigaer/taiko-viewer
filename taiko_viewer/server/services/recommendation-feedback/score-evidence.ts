import { createHash } from 'node:crypto';
import type { SongCatalogItem, V2ConstantsItem } from '../../../types/content';
import { verifiedGoalProvenance } from '../goals/provenance.ts';
import { exactRecords, measureAbility } from './ability.ts';
import { digest } from './store.ts';
import type { Observation } from './outcome.ts';
import type { LegacyScorePayload } from '../../domain/score-read-contract.ts';

// Include chart identities and note counts omitted by the portfolio presentation digest.
export function scoreCatalogDigest(songs: SongCatalogItem[]) {
  const hash = createHash('sha256');
  for (const song of songs) hash.update(digest(song));
  return hash.digest('hex');
}
export function publicationEvidence(
  raw: string,
  identity: string,
  id: string,
  sequence: number,
  catalogRevision: string,
  scoreCatalogRevision: string,
  charts: V2ConstantsItem[] | null
): Observation {
  const payload = JSON.parse(raw) as LegacyScorePayload;
  const meta = payload?._meta;
  const provenance = verifiedGoalProvenance(payload, identity, raw);
  const source = meta
    ? digest([
        meta.source,
        meta.source_account,
        meta.merge_topology,
        meta.imported_via ?? meta.importedVia ?? null
      ])
    : null;
  const records = exactRecords(Array.isArray(payload?.songs) ? payload.songs : []);

  const ability = charts && provenance ? measureAbility(charts, records) : null;
  return {
    id,
    sequence,
    source,
    observedAt: provenance && Date.parse(provenance.observedAt) <= Date.now() ? provenance.observedAt : null,
    catalogRevision,
    scoreCatalogRevision,
    records,
    ability
  };
}
