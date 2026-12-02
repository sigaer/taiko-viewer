import { createHash } from "node:crypto";
import type {
  LegacyScorePayload,
  LegacyScoreRecord as RecordRow,
  ScoreReadPort,
} from "../../domain/score-read-contract.ts";
import type { PlayMode } from "../../../types/random-v2-rating.ts";

export type Evidence = "wahlap_delta" | "kinoko_delta";
const isMissing = (value: unknown) => value == null || value === "";

export function classifyScoreRandomMode(
  row: RecordRow,
  evidence?: Evidence,
): { mode: PlayMode; inverted: boolean; scrollSpeed: number | null; reason: string } {
  const options = row.option_flg;
  if (isMissing(options)) return { mode: "normal", inverted: false, scrollSpeed: 1, reason: "no_options" };
  if (!Array.isArray(options)) return { mode: "unknown", inverted: false, scrollSpeed: null, reason: "invalid_options" };

  // Bot option icons: speed, Hidden, Don/Ka inversion (mirror.png), Random.
  const flag = options[3];
  const noFlag = isMissing(flag);
  const [speed, hidden, inversion] = [1, 0, 0].map((fallback, i) => {
    const value = options[i];
    if (noFlag && isMissing(value)) return fallback;
    return typeof value === "number" || (typeof value === "string" && /^\d+(\.\d+)?$/.test(value))
      ? Number(value) : NaN;
  });
  const inverted = inversion === 1;
  const mode = noFlag || flag === "00" ? "normal" : flag === "10" ? "small" : flag === "01" ? "large" : "unknown";
  const scrollSpeed = Number.isFinite(speed) && speed > 0 ? speed : null;
  if (mode === "unknown" || scrollSpeed === null || !Number.isFinite(hidden) || ![0, 1].includes(inversion))
    return { mode: "unknown", inverted, scrollSpeed, reason: "invalid_options" };
  if (hidden !== 0) return { mode, inverted, scrollSpeed, reason: "unsupported_modifier" };
  if (noFlag || scrollSpeed !== 1 || inverted || mode !== "normal") return { mode, inverted, scrollSpeed, reason: "record_options" };

  // The all-default 00 array is also synthesized by Hiroba and manual writers.
  if (evidence !== "wahlap_delta" && evidence !== "kinoko_delta")
    return { mode: "unknown", inverted, scrollSpeed, reason: "unproven" };
  if (evidence === "kinoko_delta" && options.length >= 8)
    return { mode: "unknown", inverted, scrollSpeed, reason: "invalid_options" };
  return { mode, inverted, scrollSpeed, reason: evidence };
}
const signature = (r: RecordRow) =>
  JSON.stringify([
    r.song_no,
    r.level,
    r.high_score,
    r.good_cnt,
    r.ok_cnt,
    r.ng_cnt,
    r.combo_cnt,
    r.pound_cnt,
    r.dondaful_combo_cnt,
    r.stage_cnt,
    r.clear_cnt,
    r.full_combo_cnt,
    r.best_score_rank,
    r.highscore_mode,
    r.highscore_datetime,
    r.update_datetime,
    r.option_flg,
  ]);
// Center hashes compact, sorted ujson (its default escapes forward slashes).
function centerHash(payload: LegacyScorePayload) {
  const meta = { ...payload._meta };
  delete meta.content_sha256;
  function canonical(value: unknown): string {
    if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
    if (value && typeof value === "object") {
      const object = value as Record<string, unknown>;
      return (
        "{" +
        Object.keys(object)
          .sort()
          .map((k) => canonical(k) + ":" + canonical(object[k]))
          .join(",") +
        "}"
      );
    }
    return JSON.stringify(value).replaceAll("/", "\\/");
  }
  return createHash("sha256")
    .update(canonical({ ...payload, _meta: meta }))
    .digest("hex");
}
function verifiedWriter(
  name: string,
  payload: LegacyScorePayload,
  identity: string,
  raw: string,
): Evidence | undefined {
  const m = payload._meta;
  if (
    !m ||
    m.schema_version !== 2 ||
    m.full !== false ||
    m.source !== "wahlap" ||
    m.source_account !== identity
  )
    return;
  if (m.imported_via === "kinoko-history") {
    const match = /^data_\d{8}_\d{6}_\d{6}_kinoko-history_([a-f0-9]{12})\.json$/.exec(name);
    if (match && createHash("sha256").update(raw).digest("hex").startsWith(match[1])) return "kinoko_delta";
    return;
  }
  // The Center emits only changed incoming rows in a delta. A locked row is copied
  // verbatim from previous current, so cannot appear in that delta.
  if (
    /^data_\d{8}_\d{6}_\d{6}\.json$/.test(name) &&
    name === "data_" + m.ts + ".json" &&
    Array.isArray(m.merge_topology) &&
    !m.merge_topology.length &&
    /^[a-f0-9]{64}$/.test(String(m.content_sha256)) &&
    Object.keys(m).every((k) =>
      [
        "schema_version",
        "full",
        "ts",
        "synced_at",
        "source",
        "source_account",
        "merge_topology",
        "content_sha256",
      ].includes(k),
    ) &&
    centerHash(payload) === m.content_sha256
  )
    return "wahlap_delta";
}
export async function findScoreEvidence(reader: ScoreReadPort, identity: string, records: RecordRow[]) {
  const wanted = new Map<string, RecordRow[]>();
  for (const row of records) {
    if (
      classifyScoreRandomMode(row).reason !== "unproven" ||
      Number(row.level) < 3 ||
      !(row.highscore_datetime || row.update_datetime)
    )
      continue;
    const key = signature(row);
    const bucket = wanted.get(key) || [];
    bucket.push(row);
    wanted.set(key, bucket);
  }
  const proofs = new Map<RecordRow, Evidence>();
  if (!wanted.size) return { proofs, limited: false };
  const names = (await reader.listHistory(identity))
    .filter((n) => /^data_\d{8}_\d{6}_\d{6}(?:_kinoko-history_[a-f0-9]{12})?\.json$/.test(n))
    .sort()
    .reverse();
  // Bound work under the publication lease. Older uncorroborated scores stay unknown.
  const limit = 128;
  for (const name of names.slice(0, limit)) {
    if (!wanted.size) break;
    const raw = await reader.readHistory(identity, name);
    let payload: LegacyScorePayload;
    try {
      payload = JSON.parse(raw);
    } catch {
      continue;
    }
    const source = payload && verifiedWriter(name, payload, identity, raw);
    if (!source || !Array.isArray(payload.songs)) continue;
    for (const row of payload.songs) {
      if (!row || !Array.isArray(row.option_flg)) continue;
      const key = signature(row),
        matching = wanted.get(key);
      if (!matching) continue;
      for (const current of matching) proofs.set(current, source);
      wanted.delete(key);
    }
  }
  return { proofs, limited: wanted.size > 0 && names.length > limit };
}
