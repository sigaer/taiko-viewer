import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { classifyScoreRandomMode, findScoreEvidence } from "../server/services/account/randomV2Evidence.ts";
import { calculateRandomRating, rankRandomPlays } from "../server/services/account/randomV2Calculation.ts";
import { aggregateCenter, fullScoreReference } from "../server/services/account/randomV2Top20.ts";
import { calculateV2, calculateV2AtAccuracy } from "../utils/rtCalculator.ts";
import { chartKey, fields } from "../types/random-v2-rating.ts";

const chart = {
  id: 1,
  songName: "fixture",
  difficulty: "oni",
  totalNotes: 100,
  subConstant1: 7,
  mainConstant: 9,
  subConstant2: 11,
  stamina: 8,
  handspeed: 10,
  burst: 12,
  complex: 7,
  rhythm: 6,
};
const small = Object.fromEntries(fields.map((k, i) => [k, { mean: chart[k] + (i + 1) / 8 }]));
const large = Object.fromEntries(fields.map((k, i) => [k, { mean: chart[k] + (i + 1) / 5 }]));
function database(ids = [1]) {
  const charts = new Map(ids.map((id) => [chartKey(id, "oni"), { ...chart, id }]));
  return {
    charts,
    index: new Map([...charts.keys()].map((k) => [k, { small, large, flags: [] }])),
    identities: new Map([[101, 1]]),
    meta: { datasetVersion: "test" },
  };
}
const record = (id = 1, flag = "00") => ({
  song_no: id,
  level: 4,
  high_score: 900000,
  good_cnt: 95,
  ok_cnt: 4,
  ng_cnt: 1,
  highscore_datetime: "2026-10-10 10:00:00",
  option_flg: [1, 0, 0, flag],
});
test("B20 takes the exact winning play and the same-sample original Top20", () => {
  const normal = { ...record(1), high_score: 950000, option_flg: undefined };
  const random = { ...record(101), option_flg: [1, 0, 1, "01"] };
  const ranked = rankRandomPlays([normal, random], new Map(), database());
  assert.equal(ranked.winners.length, 1);
  assert.equal(ranked.winners[0].record, random);
  assert.equal(ranked.winners[0].songId, 1);
  assert.equal(ranked.originalTop[0].record, normal);
  assert.equal(ranked.result.top20[0].rating, ranked.winners[0].rating);
  assert.equal("record" in ranked.result.top20[0], false);
});
test("score options identify Random and inversion independently", () => {
  for (const [flag, mode] of [
    ["00", "normal"],
    ["10", "small"],
    ["01", "large"],
    ["11", "unknown"],
    [0, "unknown"],
  ]) {
    for (const proof of ["wahlap_delta", "kinoko_delta"])
      assert.equal(classifyScoreRandomMode(record(1, flag), proof).mode, mode);
  }
  for (const source of [undefined, "manual", "hiroba", "kinoko-import", "migration", "wahlap"])
    assert.equal(classifyScoreRandomMode(record(), source).reason, "unproven");
  for (const option_flg of [
    [2, 1, 0, "00"],
    [1, 1, 0, "10"],
    [2, 1, 1, "01"],
  ])
    assert.equal(classifyScoreRandomMode({ option_flg }, "kinoko_delta").reason, "unsupported_modifier");
  for (const option_flg of [false, "10", ["", 0, 0, "00"], [0, 0, 0, "01"], [-1, 0, 0, "10"], [Infinity, 0, 0, "00"]])
    assert.equal(classifyScoreRandomMode({ option_flg }, "wahlap_delta").mode, "unknown");
});
test("all six Random/inversion combinations select constants solely by Random", async () => {
  for (const [flag, mode] of [["00", "normal"], ["10", "small"], ["01", "large"]]) {
    for (const inverted of [false, true]) {
      const row = { ...record(1, flag), option_flg: [1, 0, Number(inverted), flag] };
      const proof = !inverted && mode === "normal" ? new Map([[row, "wahlap_delta"]]) : new Map();
      const db = database();
      if (mode === "normal") db.index.clear();
      const result = calculateRandomRating([row], proof, db);
      const play = result.top20[0];
      assert.equal(play.mode, mode);
      assert.equal(play.inverted, inverted);
      assert.equal(result.inversionCount, Number(inverted));
      const expected = mode === "normal" ? chart : Object.fromEntries(fields.map(k => [k, (mode === "small" ? small : large)[k].mean]));
      const score = calculateV2({ ...chart, ...expected }, { good: 95, ok: 4, bad: 1 });
      assert.equal(play.usedConstant, expected.mainConstant);
      assert.equal(play.rating, score.rating);
      assert.deepEqual(play.dimensions, score.dimensions);
      for (const speed of [1.1, "1.5", 4]) {
        const spedUp = { ...row, option_flg: [speed, 0, Number(inverted), flag] };
        const ranked = calculateRandomRating([spedUp], new Map(), db);
        assert.equal(ranked.exclusionCounts.unsupported_modifier, 0);
        assert.deepEqual(ranked.top20, [{ ...play, scrollSpeed: Number(speed) }]);
        assert.deepEqual(ranked.sameSampleOriginal, result.sameSampleOriginal);
        assert.deepEqual(ranked.experimental, result.experimental);
      }
    }
  }
  for (const options of [[2, 1, 1, "01"], [1, 1, 1, "01"]]) {
    const result = calculateRandomRating([{ ...record(), option_flg: options }], new Map(), database());
    assert.equal(result.modeCounts.large, 1);
    assert.equal(result.inversionCount, 1);
    assert.equal(result.exclusionCounts.unsupported_modifier, 1);
    assert.equal(result.top20.length, 0);
  }
  assert.equal(classifyScoreRandomMode({ option_flg: [1, 0, 2, "01"] }).mode, "unknown");
  const reader = { listHistory() { assert.fail("explicit Random/inversion needs no historical duplicate"); } };
  await findScoreEvidence(reader, "fixture", [record(1, "01"), { ...record(), option_flg: [1, 0, 1, "00"] }]);
});
test("absent options use the original chart and rank with random scores", async () => {
  for (const option_flg of [undefined, null, "", [], [1], [1, 0, 0], [1, 0, 0, null], [1, 0, 0, ""]])
    assert.equal(classifyScoreRandomMode({ option_flg }).mode, "normal");
  const onlySpeed = classifyScoreRandomMode({ option_flg: [1.5] });
  assert.equal(onlySpeed.mode, "normal");
  assert.equal(onlySpeed.scrollSpeed, 1.5);
  assert.equal(classifyScoreRandomMode({ option_flg: [1, 1] }).reason, "unsupported_modifier");
  assert.equal(classifyScoreRandomMode({ option_flg: ["bad", 0] }).reason, "invalid_options");
  const db = database([1, 2, 3]);
  db.index.delete("1:oni");
  db.index.get("2:oni").flags = ["catalog_conflict"];
  const normal = { ...record(1), option_flg: undefined };
  const omitted = { ...record(2), option_flg: [1, 0, 0] };
  const random = record(3, "01");
  const reader = { listHistory() { assert.fail("absent options do not need history"); } };
  const evidence = await findScoreEvidence(reader, "fixture", [normal, omitted]);
  assert.equal(evidence.limited, false);
  const result = calculateRandomRating([normal, omitted, random], new Map([[random, "wahlap_delta"]]), db);
  assert.deepEqual(result.modeCounts, { normal: 2, small: 0, large: 1, unknown: 0 });
  assert.equal(result.sameSampleOriginal.charts, 3);
  assert.equal(result.experimental.charts, 3);
  assert.equal(result.exclusionCounts.missing_constants + result.exclusionCounts.quality, 0);
  assert.deepEqual(result.top20.map(r => r.mode), ["large", "normal", "normal"]);
  for (const row of result.top20.filter(r => r.mode === "normal")) assert.equal(row.usedConstant, chart.mainConstant);
  assert.ok(result.experimental.rating > result.sameSampleOriginal.rating);
});
test("only a matching account, writer, delta, content digest and performance establish evidence", async () => {
  const r = record(),
    identity = "test";
  const ts = "20261202_010203_000001";
  const source = { full: false, source: "wahlap", source_account: identity, schema_version: 2, ts };
  for (const kind of [
    "kinoko",
    "wahlap",
    "other-account",
    "tampered",
    "edited",
    "full",
    "manual",
    "hiroba",
    "repair",
  ]) {
    const meta = { ...source, imported_via: "kinoko-history" };
    if (kind === "other-account") meta.source_account = "other";
    if (kind === "full") meta.full = true;
    if (["manual", "hiroba", "repair"].includes(kind)) meta.source = kind;
    const body = { _meta: meta, songs: [kind === "edited" ? { ...r, good_cnt: 98 } : r] };
    let raw = JSON.stringify(body),
      hash = createHash("sha256").update(raw).digest("hex");
    let name = "data_" + ts + "_kinoko-history_" + hash.slice(0, 12) + ".json";
    if (kind === "tampered") raw = raw + " ";
    if (kind === "wahlap") {
      delete meta.imported_via;
      meta.merge_topology = [];
      const canonical = JSON.stringify(
        body,
        [...new Set([...Object.keys(body), ...Object.keys(meta), ...Object.keys(r)])].sort(),
      );
      meta.content_sha256 = createHash("sha256").update(canonical).digest("hex");
      raw = JSON.stringify(body);
      name = "data_" + ts + ".json";
    }
    const reader = { listHistory: async () => [name], readHistory: async () => raw };
    const { proofs } = await findScoreEvidence(reader, identity, [r]);
    assert.equal(proofs.has(r), ["kinoko", "wahlap"].includes(kind), kind);
  }
});
test("Center admission, partial judgment totals, Dondaful and its five exceptions", () => {
  for (const [id, level] of [
    [1, 4],
    [775, 4],
    [775, 5],
    [1032, 5],
    [1037, 4],
    [1356, 4],
  ]) {
    const db = database([id]),
      c = { ...chart, id, difficulty: level === 5 ? "edit" : "oni" };
    db.charts.set(chartKey(id, c.difficulty), c);
    const r = { ...record(id), level, good_cnt: 74, ok_cnt: 0, ng_cnt: 1, dondaful_combo_cnt: 1 };
    const result = calculateRandomRating([r], new Map(), db);
    assert.equal(result.fullOriginal.charts, id === 1 ? 1 : 0);
    if (id === 1)
      assert.equal(result.fullOriginal.rating, calculateV2(chart, { good: 100, ok: 0, bad: 0 }).rating);
  }
  const db = database();
  const records = [
    { ...record(), good_cnt: 76, ok_cnt: 0, ng_cnt: 1 },
    { ...record(), good_cnt: 74, ok_cnt: 0 },
    { ...record(), good_cnt: 101, dondaful_combo_cnt: 1 },
  ];
  const res = calculateRandomRating(records, new Map(), db);
  assert.equal(res.exclusionCounts.invalid_notes, 1);
  assert.equal(res.exclusionCounts.below_75, 1);
  assert.equal(res.fullOriginal.rating, calculateV2AtAccuracy(chart, 0.76, 0.01).rating);
  assert.equal(calculateV2AtAccuracy(chart, 0.75, 0.25).eligible, true);
});
test("same cohort, independent re-ranking, canonical duplicate, eight replaced fields and immutable input", () => {
  const db = database([1, 2, 3, 4, 5]);
  const records = [record(), record(101, "10"), record(2, "01"), record(3), record(4, "10"), record(5, "10")];
  const original = JSON.stringify(records),
    proof = new Map(records.filter((r) => r.song_no !== 3).map((r) => [r, "kinoko_delta"]));
  db.index.get("4:oni").flags = ["invariant_drift"];
  db.index.delete("5:oni");
  const result = calculateRandomRating(records, proof, db);
  assert.equal(result.fullOriginal.charts, 5);
  assert.equal(result.sameSampleOriginal.charts, 2);
  assert.equal(result.experimental.charts, 2);
  assert.equal(result.exclusionCounts.quality, 1);
  assert.equal(result.exclusionCounts.missing_constants, 1);
  for (const play of result.top20) {
    const means = play.songId === 2 ? large : small;
    const expected = calculateV2(
      { ...chart, ...Object.fromEntries(fields.map((k) => [k, means[k].mean])) },
      { good: 95, ok: 4, bad: 1 },
    );
    assert.deepEqual(play.dimensions, expected.dimensions);
    assert.equal(play.rating, expected.rating);
  }
  assert.equal(JSON.stringify(records), original);
  const normal = calculateRandomRating([records[0]], proof, db);
  assert.deepEqual(normal.experimental, normal.sameSampleOriginal);
  const none = calculateRandomRating([records[0]], new Map(), db);
  assert.deepEqual(none.experimental, none.sameSampleOriginal);
  assert.equal(none.experimental.charts, 0);
  assert.equal(fullScoreReference(db.charts), fullScoreReference(db.charts));
});
test("Center weighted Top20 golden values, truncated denominators and compensation", () => {
  const rows = Array.from({ length: 23 }, (_, i) => ({
    songId: i + 1,
    level: 4,
    rating: 15 - i / 10,
    score: 100 - i,
    dimensions: [1, 2, 3, 4, 5, 6],
  }));
  // Independent Center references for descending [15.0,14.9,...] and fullB=15.
  for (const [n, expected] of [
    [0, 0],
    [1, 15.5],
    [3, 15.438888888888888],
    [20, 14.581666666666667],
    [23, 14.581666666666667],
  ]) {
    const out = aggregateCenter(rows.slice(0, n), Array(7).fill({ threshold: 14, fullA: 15, fullB: 15 }));
    assert.ok(
      Math.abs(out.summary.rating - expected) < 1e-10,
      "golden " + n + " actual " + out.summary.rating,
    );
    assert.equal(out.top20.length, Math.min(n, 20));
  }
  assert.equal(aggregateCenter([rows[0], { ...rows[0], score: 300 }], Array(7).fill({ threshold: 14, fullA: 14, fullB: 14 })).top20[0].score, 300);
  const opposing = rows.map((r, i) => ({ ...r, dimensions: [i + 1, 2, 3, 4, 5, 6] }));
  assert.equal(aggregateCenter(opposing, Array(7).fill({ threshold: 14, fullA: 14, fullB: 14 })).summary.dimensions[0], 13.5);
});

test("Tournament reads agree with A for all eligible charts, including more than twenty and legacy duplicates", async () => {
  const { originalV2Catalog, fullOriginalV2 } = await import("../server/services/account/originalV2.ts");
  const ids = Array.from({ length: 25 }, (_, i) => i + 1);
  const db = database(ids);
  const original = originalV2Catalog([...db.charts.values()], ids.map(id => ({ id, legacy_ids: id === 1 ? [101] : [] })));
  const plays = ids.map((id, i) => ({ ...record(id), good_cnt: 94 - (i % 13) }));
  plays.push({ ...record(101), good_cnt: 96, option_flg: [1, 1, 0, "11"] });
  for (const sample of [[], plays.slice(0, 1), plays.slice(0, 20), plays]) {
    const result = fullOriginalV2(sample, original);
    assert.deepEqual(result, calculateRandomRating(sample, new Map(), db).fullOriginal);
    assert.equal(result.charts, Math.min(sample.length, 25));
  }
});
