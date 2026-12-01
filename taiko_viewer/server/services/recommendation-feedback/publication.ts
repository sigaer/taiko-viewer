import type { BindingIdentity } from '../../internal/account/binding-identity.ts';
import { scorePublication } from '../taiko-domain/publication.ts';
import { getDomainScoreReader } from '../taiko-domain/read.ts';
import { getSongCatalog } from '../content';
import { getV2ConstantsRowsSnapshot } from '../content/v2Constants';
import { catalogView } from '../recommendation-portfolio/catalog.ts';
import { scoreCatalogDigest, publicationEvidence } from './score-evidence.ts';
import type { Observation } from './outcome.ts';

export async function readObservation(
  binding: BindingIdentity,
  specialist: boolean
): Promise<Observation | null> {
  const identity = binding.taiko_id,
    manifest = scorePublication(identity);
  if (!manifest || manifest.identity !== identity || !manifest.files.current) return null;
  // Use the original score keys. Catalog aliases and display normalizers cannot substitute a chart.
  const raw = await getDomainScoreReader().readRawCurrent(identity);
  const songs = await getSongCatalog();
  const catalog = catalogView(songs);
  const model = specialist ? await getV2ConstantsRowsSnapshot().catch(() => null) : null;
  return publicationEvidence(
    raw,
    identity,
    manifest.commitId,
    manifest.sequence,
    catalog.revision,
    scoreCatalogDigest(songs),
    model?.rows ?? null
  );
}
