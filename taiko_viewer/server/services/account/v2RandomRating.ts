import { createError } from "h3";
import { withPersonalScoreRead } from "./personal";
import { getDomainScoreReader } from "../taiko-domain/read";
import { getRandomV2Constants } from "../content/randomV2Constants";
import { calculateRandomRating } from "./randomV2Calculation";
import { findScoreEvidence } from "./randomV2Evidence";
import type { LegacyScorePayload } from "../../domain/score-read-contract";

export async function getV2RandomRating(userId: number) {
  return withPersonalScoreRead(userId, async (binding) => {
    const reader = getDomainScoreReader();
    const [db, snapshot] = await Promise.all([getRandomV2Constants(), reader.readCurrent(binding.taiko_id)]);
    // readCurrent's normalized view can already have discarded legacy-ID duplicates.
    // The raw bytes belong to this very same lease and revision.
    const records = (JSON.parse(snapshot.raw) as LegacyScorePayload).songs || [];
    if (!Array.isArray(records) || records.some(row => !row || typeof row !== "object")) {
      throw createError({statusCode:422,statusMessage:"Invalid score snapshot"});
    }
    const evidence = await findScoreEvidence(reader, binding.taiko_id, records);
    return {
      ...calculateRandomRating(records, evidence.proofs, db),
      scoreRevision: snapshot.revision,
      evidenceLimited: evidence.limited,
    };
  });
}
