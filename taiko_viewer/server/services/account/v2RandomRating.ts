import { playerPresentation, type Presentation } from "../../internal/account/presentation.ts";
import { renderRandomB20 } from "./randomV2Image";
import { createError } from "h3";
import { withPersonalScoreRead } from "./personal";
import { getDomainScoreReader } from "../taiko-domain/read";
import { getRandomV2Constants } from "../content/randomV2Constants";
import { rankRandomPlays } from "./randomV2Calculation";
import { findScoreEvidence } from "./randomV2Evidence";
import type { LegacyScorePayload } from "../../domain/score-read-contract";

async function readRandomRating(taikoId: string) {
  const reader = getDomainScoreReader();
  const [db, snapshot] = await Promise.all([getRandomV2Constants(), reader.readCurrent(taikoId)]);
  // The normalized snapshot may have discarded a winning legacy-ID duplicate.
  const payload = JSON.parse(snapshot.raw) as LegacyScorePayload;
  const records = payload.songs ?? [];
  if (!Array.isArray(records) || records.some(row => !row || typeof row !== "object")) {
    throw createError({ statusCode: 422, statusMessage: "Invalid score snapshot" });
  }
  const evidence = await findScoreEvidence(reader, taikoId, records);
  const ranking = rankRandomPlays(records, evidence.proofs, db);
  return {
    ranking,
    rating: { ...ranking.result, scoreRevision: snapshot.revision, evidenceLimited: evidence.limited },
    profile: payload.profile,
    capturedAt: snapshot.capturedAt
  };
}

export async function getV2RandomRating(userId: number) {
  return withPersonalScoreRead(userId, async binding => (await readRandomRating(binding.taiko_id)).rating);
}

export async function getV2RandomB20Image(userId: number, revision: unknown, dataset: unknown, preferences?: Presentation) {
  return withPersonalScoreRead(userId, async binding => {
    const { ranking, rating, profile, capturedAt } = await readRandomRating(binding.taiko_id);
    if ((revision && revision !== rating.scoreRevision) || (dataset && dataset !== rating.datasetVersion)) {
      throw createError({ statusCode: 409, statusMessage: "Rating snapshot changed" });
    }
    if (!ranking.winners.length) throw createError({ statusCode: 422, statusMessage: "No eligible scores" });
    return renderRandomB20(ranking, profile, capturedAt, binding.taiko_id, playerPresentation(binding.source, preferences));
  });
}
