import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, lstat } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "csv-parse";
import {
  chartKey,
  difficulties,
  fields,
  modes,
  type Field,
  type RandomChart,
  type Statistics,
} from "../../../types/random-v2-rating.ts";

const files = ["manifest.json", "summary.csv", "skipped.csv"] as const;
type Csv = Record<string, string>;
export const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
function check(valid: unknown, message: string): asserts valid {
  if (!valid) throw new Error(message);
}
const numeric = (r: Csv, k: string) => {
  const v = r[k];
  check(v?.trim() && Number.isFinite(Number(v)), "invalid_numeric_field");
  return Number(v);
};
const difficultyOf = (r: Csv) => {
  const d = difficulties.find((d) => d === r.difficulty);
  check(d && Number.isSafeInteger(numeric(r, "id")) && Number(r.id) > 0, "invalid_chart_key");
  return d;
};
const fieldMap = <T>(fn: (key: Field) => T) =>
  Object.fromEntries(fields.map((key) => [key, fn(key)])) as Record<Field, T>;
const csvNames: Partial<Record<Field, string>> = {
  subConstant1: "sub_constant_1",
  mainConstant: "main_constant",
  subConstant2: "sub_constant_2",
};
const csvField = (k: Field) => csvNames[k] ?? k;
const statNames = {
  mean: "mean",
  median: "median",
  std: "std",
  p10: "p10",
  p25: "p25",
  p75: "p75",
  p90: "p90",
  min: "min",
  max: "max",
  probability: "probability_gt_original_tolerance_1e-9",
  ciLow: "mean_delta_ci95_normal_lower",
  ciHigh: "mean_delta_ci95_normal_upper",
};
async function readCsv(path: string | Buffer, expected: { sha256: string; bytes: number }, visit: (r: Csv) => void) {
  const fd = typeof path === "string" ? await open(path, constants.O_RDONLY | constants.O_NOFOLLOW) : undefined;
  try {
    const stream = await (async () => {
      if (Buffer.isBuffer(path)) {
        check(path.length === expected.bytes, "file_size_mismatch");
        return Readable.from((function* () {
          for (let i=0; i<path.length; i+=65536) yield path.subarray(i,i+65536);
        })());
      }
      check(fd, "missing_file");
      const info = await fd.stat();
      check(info.isFile() && info.size === expected.bytes, "file_size_mismatch");
      return fd.createReadStream({autoClose:false});
    })();
    const hash = createHash("sha256");
    const parser = parse({ bom: true, columns: true, skip_empty_lines: true, max_record_size: 256 * 1024 });
    stream.on("error", (e) => parser.destroy(e));
    stream.on("data", (chunk) => hash.update(chunk));
    stream.pipe(parser);
    try {
      for await (const row of parser) visit(row);
    } finally {
      stream.destroy();
    }
    check(hash.digest("hex") === expected.sha256, "file_hash_mismatch");
  } finally {
    await fd?.close();
  }
}
async function load(dir: string) {
  const fd = await open(join(dir, files[0]), constants.O_RDONLY | constants.O_NOFOLLOW);
  let raw: string;
  try {
    const info = await fd.stat();
    check(info.isFile() && info.size < 8 * 1024 * 1024, "invalid_manifest");
    raw = await fd.readFile("utf8");
  } finally {
    await fd.close();
  }
  return parseRandomV2(raw, name => join(dir, name));
}

export async function parseRandomV2(raw:string, source:(name:string)=>string|Buffer) {
  const manifest = JSON.parse(raw);
  const coverage = manifest.coverage;
  const samples = manifest.random.samples_per_mode;
  check(
    manifest.schema_version === 1 &&
      manifest.status === "complete" &&
      manifest.audit.status === "PASS" &&
      manifest.audit.complete_partition &&
      samples === 1000 &&
      coverage.samples_per_chart_per_mode === samples,
    "invalid_manifest",
  );
  const index = new Map<string, RandomChart>();
  const skipped = new Map<string, string>();
  const repairs = new Map<
    string,
    { extracted_sha256: string; extracted_path: string; identity_matches: boolean; side: string }
  >();
  for (const revision of [manifest.repair_revision, manifest.p1_revision]) {
    for (const proof of revision?.approval?.approved ?? [])
      repairs.set(chartKey(Number(proof.id), proof.difficulty), proof);
  }
  await readCsv(source(files[1]), manifest.output_files["summary.csv"], (r) => {
    const difficulty = difficultyOf(r),
      songId = Number(r.id),
      key = chartKey(songId, difficulty);
    check(!index.has(key), "duplicate_chart");
    check(numeric(r, "samples_per_mode") === samples, "invalid_samples");
    const repair = repairs.get(key),
      side = r.source_side || "single";
    const hash =
      repair?.extracted_path === r.tja_path && repair.identity_matches
        ? repair.extracted_sha256
        : manifest.tja_files[r.tja_path]?.sha256;
    check(/^[0-9a-f]{64}$/.test(r.tja_sha256) && hash === r.tja_sha256, "invalid_tja_hash");
    const flags: string[] = [];
    if (
      !["stamina", "handspeed", "burst", "rhythm"]
        .map((k) => numeric(r, "invariant_" + k + "_delta_from_production"))
        .every((v) => Math.abs(v) <= 1e-9)
    )
      flags.push("invariant_drift");
    check(
      ["false", "true"].includes(r.catalog_note_metadata_conflict?.toLowerCase()),
      "invalid_metadata_flag",
    );
    if (r.catalog_note_metadata_conflict.toLowerCase() === "true") flags.push("catalog_conflict");
    if (
      side !== "single" ||
      (repair && repair.side !== side) ||
      ![difficulty, difficulty + "_single"].includes(r.course) ||
      !["unbranched", "master"].includes(r.branch)
    )
      flags.push("chart_identity");
    const stats = (mode: (typeof modes)[number]) =>
      fieldMap((k) => {
        const prefix = mode + "_" + csvField(k) + "_";
        check(numeric(r, prefix + "n") === samples, "invalid_samples");
        const s = Object.fromEntries(
          Object.entries(statNames).map(([name, col]) => [name, numeric(r, prefix + col)]),
        ) as Statistics;
        check(
          s.std >= 0 &&
            s.ciLow <= s.ciHigh &&
            s.probability >= 0 &&
            s.probability <= 1 &&
            s.min <= s.p10 &&
            s.p10 <= s.p25 &&
            s.p25 <= s.median &&
            s.median <= s.p75 &&
            s.p75 <= s.p90 &&
            s.p90 <= s.max,
          "invalid_distribution",
        );
        return s;
      });
    const totalNotes = numeric(r, "totalNotes");
    check(Number.isSafeInteger(totalNotes) && totalNotes > 0, "invalid_notes");
    index.set(key, {
      songId,
      difficulty,
      title: r.title,
      totalNotes,
      course: r.course,
      branch: r.branch,
      side,
      tjaHash: hash,
      flags,
      original: fieldMap((k) => numeric(r, "original_" + csvField(k))),
      small: stats("small"),
      large: stats("large"),
    });
  });
  await readCsv(source(files[2]), manifest.output_files["skipped.csv"], (r) => {
    const key = chartKey(numeric(r, "id"), difficultyOf(r));
    check(!index.has(key) && !skipped.has(key) && r.reason, "invalid_skipped");
    skipped.set(key, r.reason === "too_few_notes" ? "too_few_notes" : "not_simulated");
  });
  check(
    coverage.total_random_results === index.size * 2 * samples &&
      index.size === coverage.completed_charts &&
      skipped.size === coverage.skipped_charts &&
      index.size + skipped.size === coverage.total_v2_charts &&
      manifest.total_v2_rows === coverage.total_v2_charts,
    "coverage_mismatch",
  );
  return {
    index,
    skipped,
    datasetVersion: digest(raw),
    generatedAt: new Date(manifest.finished_unix * 1000).toISOString(),
    algorithmVersion: String(manifest.model),
    samplesPerMode: samples as number,
    inputs: manifest.input_hashes as Record<string, string>,
  };
}

export async function fileRevision(paths: string[]) {
  return JSON.stringify(
    await Promise.all(
      paths.map(async (path) => {
        const s = await lstat(path, { bigint: true });
        check(s.isFile(), "invalid_dataset_file");
        // On coarse-clock filesystems an in-place rewrite can retain all stat fields.
        // Tiny manifests and skip lists are cheap to fingerprint directly.
        let signature = "";
        if (s.size <= 4096) {
          const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
          try {
            signature = digest(await fd.readFile());
          } finally {
            await fd.close();
          }
        }
        return [path, s.ino, s.size, s.ctimeNs, s.mtimeNs, signature].map(String);
      }),
    ),
  );
}
let cache: { key: string; result: ReturnType<typeof load> } | undefined;
export async function readRandomV2Files(dir: string) {
  const paths = files.map((name) => join(dir, name));
  const key = await fileRevision(paths);
  if (cache?.key !== key) {
    const result = load(dir).then(async (dataset) => {
      check((await fileRevision(paths)) === key, "dataset_changed");
      return dataset;
    });
    cache = { key, result };
  }
  return cache.result;
}
