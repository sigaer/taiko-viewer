import { createError } from "h3";
import type { LegacyScorePayload } from "../../domain/score-read-contract";
import type { rankRandomPlays } from "./randomV2Calculation";
import { computeChannel } from "../../infrastructure/da2/compute-channel.ts";
import { postgresMode } from "../../infrastructure/da2/connection.ts";
import { runPythonImage } from "./charts";

type Ranking = ReturnType<typeof rankRandomPlays>;

function cardEntry({ record, songId, level, score, good, ok, bad, mode, inverted, scrollSpeed, rating }: Ranking["winners"][number]) {
  // The renderer expects numeric speed and inversion, including for legacy string flags.
  const flags = Array.isArray(record.option_flg) && record.option_flg.length
    ? [scrollSpeed, 0, Number(inverted), { normal: "00", small: "10", large: "01", unknown: "" }[mode]]
    : [];
  return {
    song_no: songId, level, high_score: score, good_cnt: good, ok_cnt: ok, ng_cnt: bad, rating,
    option_flg: flags, best_score_rank: Number(record.best_score_rank) || 0,
    clear_cnt: Number(record.clear_cnt) || 0, full_combo_cnt: Number(record.full_combo_cnt) || 0,
    dondaful_combo_cnt: Number(record.dondaful_combo_cnt) || 0, _hiroba_crown: record._hiroba_crown
  };
}

// Fixed numeric card fields keep the same 20 plays and modifiers within
// the worker's existing frame. The worker obtains the profile from PostgreSQL.
function encodeCard(play: Ranking["winners"][number]) {
  const c = cardEntry(play);
  return JSON.stringify([
    c.song_no, c.level, c.high_score, c.good_cnt, c.ok_cnt, c.ng_cnt, c.rating,
    c.option_flg, c.best_score_rank, c.clear_cnt, c.full_combo_cnt, c.dondaful_combo_cnt,
    c._hiroba_crown
  ]);
}

let rendering = false;
export async function renderRandomB20(ranking: Ranking, profile: LegacyScorePayload["profile"], capturedAt: string, sourceId: string) {
  if (rendering) throw createError({ statusCode: 503, statusMessage: "B20 renderer busy" });
  rendering = true;
  try {
    if (postgresMode()) {
      const { experimental, sameSampleOriginal } = ranking.result;
      return await computeChannel("chart", [
        sourceId, "random-b20", capturedAt,
        JSON.stringify([experimental.rating, experimental.dimensions]),
        JSON.stringify([sameSampleOriginal.rating, sameSampleOriginal.dimensions]),
        String(ranking.winners.length),
        ...ranking.winners.map(encodeCard),
        ...ranking.originalTop.map(p => JSON.stringify([p.songId, p.level, p.rating]))
      ]);
    }
    const source = await useStorage("assets:server").getItemRaw("random_v2_b20.py");
    if (!source) throw new Error("Missing B20 renderer");
    const script = typeof source === "string" ? source : Buffer.from(source).toString("utf8");
    const costume = (profile?.gameCostume ?? {}) as Record<string, unknown>;
    const input = {
      entries: ranking.winners.map(cardEntry),
      costume: { ...costume, mydon_name: profile?.mydon_name || costume.mydon_name || "" },
      experimental: ranking.result.experimental,
      original: ranking.result.sameSampleOriginal,
      originalTop: ranking.originalTop.map(p => [p.songId, p.level, p.rating]),
      capturedAt
    };
    return await runPythonImage(script, [], JSON.stringify(input));
  } finally {
    rendering = false;
  }
}
