import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parse } from "csv-parse/sync";
import { readRandomV2Files } from "./fixtures/randomV2Files.ts";
import { digest } from "../server/services/content/randomV2Files.ts";
import { joinExperiment, queryExperiment } from "../server/services/content/randomV2Catalog.ts";

const dir = process.env.TAIKO_RANDOM_V2_EXPERIMENT_DIR,
  songsDir = process.env.TAIKO_RANDOM_V2_QA_SONGS;
test(
  "installed manifest, chart hashes, original eight fields, sampled partition and queries",
  { skip: !dir || !songsDir },
  async (t) => {
    const [a, b] = await Promise.all([readRandomV2Files(dir), readRandomV2Files(dir)]);
    assert.ok(a === b);
    const csv = await readFile(join(songsDir, "constants_id_v2.csv"), "utf8");
    assert.equal(digest(csv), a.inputs["production_api_constants_id_v2.csv"]);
    const rows = parse(csv, { columns: true, bom: true, skip_empty_lines: true }).map((r) => ({
      id: +r.id,
      songName: r.title,
      difficulty: r.difficulty,
      totalNotes: +r.totalNotes,
      subConstant1: +r.sub_constant_1,
      mainConstant: +r.main_constant,
      subConstant2: +r.sub_constant_2,
      stamina: +r.stamina,
      handspeed: +r.handspeed,
      burst: +r.burst,
      complex: +r.complex,
      rhythm: +r.rhythm,
    }));
    const songs = JSON.parse(await readFile(join(songsDir, "song_data.json"), "utf8"));
    const db = joinExperiment(a, rows, songs);
    assert.equal(db.meta.coverage.simulated + db.meta.coverage.skipped, rows.length);
    assert.equal(db.meta.dataQuality.baseline_mismatch || 0, 0);
    const manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"));
    const added = new Set(
      [manifest.repair_revision, manifest.p1_revision].flatMap(
        (m) => m?.approval.approved.map((p) => p.id + ":" + p.difficulty) || [],
      ),
    );
    const previous = [...a.index].filter(([k]) => !added.has(k)).map(([, row]) => row);
    const oldQuality = previous.filter(
      (r) => !r.flags.includes("invariant_drift") && !r.flags.includes("catalog_conflict"),
    ).length;
    t.diagnostic(
      JSON.stringify({
        coverage: db.meta.coverage,
        dataQuality: db.meta.dataQuality,
        previousCount: previous.length,
        previousEligible: oldQuality,
        invariant: previous.filter((r) => r.flags.includes("invariant_drift")).length,
        conflict: previous.filter((r) => r.flags.includes("catalog_conflict")).length,
      }),
    );
    if (
      manifest.output_files["summary.csv"].sha256 ===
      "560d717d2aa8cf2181b235576e0c2c880c16414000f3a24ab377a38fc4d75b36"
    ) {
      assert.equal(previous.length, 6142);
      assert.equal(oldQuality, 6108);
      assert.equal(previous.filter(r => r.flags.includes("invariant_drift")).length, 15);
      assert.equal(previous.filter(r => r.flags.includes("catalog_conflict")).length, 19);
      assert.equal(previous.filter(r => r.flags.includes("invariant_drift") && r.flags.includes("catalog_conflict")).length, 0);
      assert.equal(rows.length - previous.length, 18);
      assert.deepEqual(db.meta.dataQuality, {catalog_conflict: 27, chart_identity: 3, invariant_drift: 15});
      assert.equal(db.meta.coverage.eligible, 6111);
      assert.equal(a.index.size, 6156);
      assert.equal(a.skipped.size, 4);
    }
    const query = queryExperiment(db, {
      mode: "large",
      dimension: "mainConstant",
      min: 2,
      max: 6,
      sortBy: "impact",
      pageSize: 3,
    });
    assert.equal(query.items.length, 3);
    assert.ok(query.items.every((r) => r.mean.mainConstant >= 2 && r.mean.mainConstant <= 6 && !r.large));
    assert.ok(Math.abs(query.items[0].delta) >= Math.abs(query.items[1].delta));
    const sample = query.items[0],
      detail = queryExperiment(db, { songId: sample.songId, difficulty: sample.difficulty });
    assert.equal(detail.items[0].large.mainConstant.mean, sample.mean.mainConstant);
    assert.ok(!JSON.stringify(detail).includes("/home/"));
    const changed = joinExperiment(
      a,
      rows.map((r, i) => (i ? r : { ...r, stamina: r.stamina + 1 })),
      songs,
    );
    assert.equal(changed.meta.coverage.eligible, db.meta.coverage.eligible);
  },
);
test("changed manifest invalidates the promise; corrupt or symlinked CSV is rejected", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "random-v2-test-"));
  try {
    const summary = "id,title,difficulty\n",
      skipped = 'id,title,difficulty,reason\n7,"one, two",oni,too_few_notes\n';
    const fileInfo = (v) => ({ sha256: digest(v), bytes: Buffer.byteLength(v) });
    const m = {
      schema_version: 1,
      status: "complete",
      audit: { status: "PASS", complete_partition: true },
      random: { samples_per_mode: 1000 },
      coverage: {
        samples_per_chart_per_mode: 1000,
        completed_charts: 0,
        skipped_charts: 1,
        total_v2_charts: 1,
        total_random_results: 0,
      },
      total_v2_rows: 1,
      model: "fixture",
      output_files: { "summary.csv": fileInfo(summary), "skipped.csv": fileInfo(skipped) },
      finished_unix: 1,
      input_hashes: {},
    };
    const put = (name, v) => writeFile(join(scratch, name), v);
    await put("summary.csv", summary);
    await put("skipped.csv", skipped);
    await put("manifest.json", JSON.stringify(m));
    const first = await readRandomV2Files(scratch);
    await put("manifest.json", JSON.stringify({ ...m, finished_unix: 2 }));
    assert.notEqual((await readRandomV2Files(scratch)).datasetVersion, first.datasetVersion);
    await put("skipped.csv", skipped.replace("one", "two"));
    await assert.rejects(readRandomV2Files(scratch), /hash_mismatch/);
    const { symlink } = await import("node:fs/promises");
    await rm(join(scratch, "skipped.csv"));
    await symlink("summary.csv", join(scratch, "skipped.csv"));
    await assert.rejects(readRandomV2Files(scratch));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("reuse a simulation across metadata changes; isolate ambiguous chart keys", () => {
  const stats = { mainConstant: { mean: 7.25 } };
  const chart = { id: 12, difficulty: "oni", totalNotes: 78, mainConstant: 7.1 };
  const song = { id: 12, level_4: 7, max_combo: [0, 0, 0, 78] };
  const sample = {
    songId: 12, difficulty: "oni", totalNotes: 78, original: { mainConstant: 7 },
    flags: [], tjaHash: "", small: stats, large: stats,
  };
  const data = {
    datasetVersion: "earlier", skipped: new Map(), index: new Map([
      ["12:oni", sample], ["13:oni", { ...sample, songId: 13 }],
    ]),
  };
  const result = joinExperiment(data, [chart, { ...chart, id: 13 }, { ...chart, id: 13 }],
    [song, { ...song, id: 13 }]);
  assert.equal(result.meta.coverage.eligible, 1);
  assert.equal(result.index.get("12:oni").original.mainConstant, 7.1);
  assert.equal(result.index.get("12:oni").small, stats);
  assert.deepEqual(result.index.get("13:oni").flags, ["chart_identity"]);
  assert.equal(result.index.has("12:hard"), false);
});
