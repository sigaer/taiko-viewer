import type { LegacyScorePayload } from "../../domain/score-read-contract.ts";
import { publishedOriginalV2 } from "../../infrastructure/da2/constants.ts";
import { currentScoreScope, withScoreRead } from "../../infrastructure/taiko-publication/scope.ts";
import { currentScoreUpdatedAt } from "../taiko-domain/publication.ts";
import { fullOriginalV2, originalV2Catalog } from "../account/originalV2.ts";
import { RatingError, type TournamentRating } from "./contract.ts";

type Published = Awaited<ReturnType<typeof publishedOriginalV2>>;
let last: (Published & { catalog: ReturnType<typeof originalV2Catalog> }) | undefined;

// Only immutable catalog inputs are cached. Each request reads the current
// publication, including legacy-ID duplicates before score normalization.
async function catalog() {
  const { rows, songs } = await publishedOriginalV2();
  if (last?.rows !== rows || last.songs !== songs)
    last = { rows, songs, catalog: originalV2Catalog(rows, songs) };
  return last.catalog;
}

export async function readRating(identity: string, signal: AbortSignal, recheck: () => Promise<void>): Promise<TournamentRating> {
  return withScoreRead({ identity, now: () => new Date().toISOString(), lifetimeSeconds: 7 }, async () => {
    signal.throwIfAborted();
    await recheck();
    signal.throwIfAborted();
    const reader = currentScoreScope(identity)!.reader;
    if (!await reader.currentExists(identity))
      return { rating: null, sampleCount: 0, scoresUpdatedAt: null };

    const current = JSON.parse(await reader.readRawCurrent(identity)) as LegacyScorePayload;
    if (!current || typeof current !== "object" || Array.isArray(current)) throw new RatingError("UNAVAILABLE");
    const songs = current.songs ?? [];
    if (!Array.isArray(songs) || songs.length > 20000 ||
        songs.some(row => !row || typeof row !== "object" || Array.isArray(row)))
      throw new RatingError("UNAVAILABLE");
    const scoresUpdatedAt = await currentScoreUpdatedAt(identity);
    if (!songs.length) return { rating: null, sampleCount: 0, scoresUpdatedAt };
    signal.throwIfAborted();
    const db = await catalog();
    signal.throwIfAborted();
    const { rating, charts } = fullOriginalV2(songs, db);
    if (!Number.isFinite(rating) || rating < 0 || rating > 100) throw new RatingError("UNAVAILABLE");
    return { rating: charts ? Number(rating.toFixed(4)) : null, sampleCount: charts, scoresUpdatedAt };
  });
}
