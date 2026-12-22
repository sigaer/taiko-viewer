#!/usr/bin/env python3
"""Build V2 chart and three-song course portraits offline, under run_qa.sh."""
from __future__ import annotations

import argparse
from collections import Counter
import csv
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

from build import MAX_INPUT_BYTES, build as build_conditions, digest, load_json, save
from portraits import PORTRAIT_VERSION, aggregate_course, chart_portrait, condition_pressure, constants_row, timing_summary

REPO = Path(__file__).resolve().parents[2]
MAX_TJA_BYTES = 512 * 1024
MAX_CHARTS = 512


def prepare_timeline(work: Path, node: str) -> tuple[Path, list[dict]]:
    vendor = REPO / "taiko_viewer/vendor/tja"
    manifest = load_json(vendor / "sources.json")
    identities = []
    for relative, expected in manifest["TJARenderer"]["files"].items():
        path = vendor / "TJARenderer" / relative
        data = path.read_bytes()
        actual = hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()
        if actual != expected:
            raise ValueError(f"pinned parser identity mismatch: {relative}")
        identities.append({"file": f"TJARenderer/{relative}", "sha256": hashlib.sha256(data).hexdigest()})
    for path in (Path(__file__), *(Path(__file__).with_name(name) for name in
                 ("timeline.ts", "portraits.py", "conditions.py", "build.py", "snapshot.py"))):
        identities.append({"file": path.name, "sha256": digest(path)})
    work.mkdir(parents=True, exist_ok=True)
    helper = work / "dojo-timeline.mjs"
    command = [str(REPO / "taiko_viewer/node_modules/.bin/esbuild"),
               str(Path(__file__).with_name("timeline.ts")), "--bundle", "--platform=node", "--format=esm", f"--outfile={helper}"]
    result = subprocess.run(command, capture_output=True, text=True, timeout=30)
    if result.returncode:
        raise ValueError("timeline compilation failed: " + result.stderr[:300])
    # Node existence/compatibility is checked before reading hundreds of files.
    subprocess.run([node, "--version"], capture_output=True, check=True, timeout=5)
    return helper, identities


def v2_catalog(path: Path) -> dict:
    if path.stat().st_size > MAX_INPUT_BYTES:
        raise ValueError("constants CSV exceeds input limit")
    rows = {}
    with path.open(encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            key = int(row["id"]), row["difficulty"]
            if key in rows:
                raise ValueError("duplicate V2 chart identity")
            try:
                rows[key] = constants_row(row)
            except ValueError:
                # A bad row is unavailable, not a silent zero-valued constant.
                rows[key] = None
    return rows


def build(songs_dir: Path, viewer_data: Path, tja_root: Path, work: Path, node: str) -> tuple[dict, dict, dict]:
    started = time.monotonic()
    condition_model, condition_audit = build_conditions(songs_dir, viewer_data)
    files = {(viewer_data if row["role"] == "snapshot" else songs_dir) / row["file"]: row["sha256"]
             for row in condition_model["sourceManifest"]}
    song_path = songs_dir / "song_data.json"
    files[song_path] = digest(song_path)
    if any(digest(path) != expected for path, expected in files.items()):
        raise ValueError("condition sources changed before portrait build")
    if song_path.stat().st_size > MAX_INPUT_BYTES:
        raise ValueError("song catalog exceeds input limit")
    metadata = {}
    for row in json.loads(song_path.read_text(encoding="utf-8")):
        if type(row.get("id")) is not int or row["id"] <= 0 or row["id"] in metadata:
            raise ValueError("invalid or duplicate catalog song ID")
        metadata[row["id"]] = row
    v2 = v2_catalog(songs_dir / "constants_id_v2.csv")
    helper, parser_identity = prepare_timeline(work, node)
    cache, tja_sources, portraits, profile_rows = {}, {}, {}, []

    def timing(meta: dict | None, difficulty: str) -> tuple[dict | None, str | None]:
        if time.monotonic() - started > 300:
            raise ValueError("portrait build exceeds five-minute deadline")
        relative = (meta or {}).get("tja_path")
        if not relative:
            return None, None
        path = (tja_root / relative).resolve()
        if not path.is_relative_to(tja_root) or not path.is_file():
            return {"status": "unavailable", "reason": "tja_path_unavailable"}, None
        relative = path.relative_to(tja_root).as_posix()
        if relative not in cache:
            if len(cache) >= MAX_CHARTS:
                raise ValueError("TJA file limit exceeded")
            if path.stat().st_size > MAX_TJA_BYTES:
                cache[relative] = {"_failure": "tja_size_limit"}
            else:
                data = path.read_bytes()
                tja_sources[relative] = hashlib.sha256(data).hexdigest()
                try:
                    text = data.decode("utf-8-sig")
                    result = subprocess.run([node, "--max-old-space-size=256", str(helper)],
                                            input=text, capture_output=True, text=True, timeout=10)
                    if result.returncode or len(result.stdout) > 128 * 1024:
                        cache[relative] = {"_failure": "tja_parser_failed"}
                    else:
                        cache[relative] = json.loads(result.stdout)
                except (UnicodeDecodeError, subprocess.TimeoutExpired, json.JSONDecodeError):
                    cache[relative] = {"_failure": "tja_encoding_timeout_or_output_error"}
        results = cache[relative]
        return results.get(difficulty, {"status": "unavailable", "reason": results.get("_failure", "tja_course_missing")}), relative

    for profile in condition_model["profiles"]:
        chart_keys, selected = [], []
        for song in profile["songs"]:
            key = f'{song["sourceId"]}:{song["difficulty"]}:{song["notes"]}'
            if type(song["sourceId"]) is not int or song["sourceId"] <= 0:
                key = f'unresolved:{profile["id"]}:{song["songIndex"]}'
            if key not in portraits:
                if len(portraits) >= MAX_CHARTS:
                    raise ValueError("chart portrait limit exceeded")
                meta = metadata.get(song["sourceId"])
                temporal, relative = timing(meta, song["difficulty"])
                chart = chart_portrait(song, meta, v2.get((song["sourceId"], song["difficulty"])), temporal)
                chart["id"] = key
                chart["title"] = song["title"]
                chart["tjaSource"] = {"path": relative, "sha256": tja_sources.get(relative)} if relative else None
                portraits[key] = chart
            chart_keys.append(key)
            selected.append(portraits[key])
        aggregate = aggregate_course(selected)
        temporal_summary = timing_summary(selected)
        pressure = {tier: condition_pressure(data, selected) for tier, data in profile["tiers"].items()}
        profile_rows.append({"id": profile["id"], "year": profile["year"], "region": profile["region"],
                             "grade": profile["grade"], "charts": chart_keys, "source": profile["source"],
                             "aggregate": aggregate, "timingSummary": temporal_summary, "conditions": pressure,
                             "conditionRules": {tier: data["rules"] for tier, data in profile["tiers"].items()},
                             "conditionIssues": {tier: data["issues"] for tier, data in profile["tiers"].items()},
                             "v2PortraitReady": aggregate is not None,
                             "timingReady": temporal_summary["status"] == "ready",
                             "referenceReady": profile["conditionTemplateReady"] and aggregate is not None,
                             "conditionTemplateReady": profile["conditionTemplateReady"]})
    if any(digest(path) != expected for path, expected in files.items()) or any(
            digest(tja_root / relative) != expected for relative, expected in tja_sources.items()):
        raise ValueError("sources changed during portrait build")
    manifest = [*condition_model["sourceManifest"], {"file": song_path.name, "role": "catalog", "sha256": files[song_path]}]
    tja_manifest = [{"path": key, "sha256": value} for key, value in sorted(tja_sources.items())]
    identity = hashlib.sha256(json.dumps([manifest, parser_identity, tja_manifest], sort_keys=True).encode()).hexdigest()
    common = {"modelVersion": PORTRAIT_VERSION, "buildIdentity": identity, "sourceManifest": manifest,
              "implementationManifest": parser_identity}
    charts = {**common, "tjaSources": tja_manifest, "charts": list(portraits.values())}
    courses = {**common, "semantics": {
        "constants": "imported V2 scale; 75/main/99 are not pass probabilities",
        "duration": "TJA grid START-to-END; DELAY/unsupported timing is unavailable",
        "load": "stamina constant times chart minutes; no inter-song rest or human fatigue model",
        "rollRate": "conditional on balloon clearance; catalog effective windows and literal TJA spans distinguished",
        "readiness": "referenceReady means local conditions and V2 notes align; not generation readiness",
        "precision": "judgment-constraint floor kept separately from five static dimensions",
    }, "profiles": profile_rows}
    summary = {"profiles": len(profile_rows), "uniqueChartPortraits": len(portraits),
               "v2ChartPortraits": sum(c["v2"] is not None for c in portraits.values()),
               "timedChartPortraits": sum(c["timing"]["status"] == "ready" for c in portraits.values()),
               "v2CoursePortraits": sum(p["v2PortraitReady"] for p in profile_rows),
               "timedCourses": sum(p["timingReady"] for p in profile_rows),
               "v2TimedCoursePortraits": sum(p["v2PortraitReady"] and p["timingReady"] for p in profile_rows),
               "referencesReady": sum(p["referenceReady"] for p in profile_rows),
               "longNoteSourceCounts": dict(sorted(Counter(c["longNotes"]["status"] for c in portraits.values()).items())),
               "chartIssueCounts": dict(sorted(Counter(code for c in portraits.values() for code in c["issues"]).items()))}
    by_year = {year: {"profiles": sum(p["year"] == year for p in profile_rows),
                      "v2Portraits": sum(p["year"] == year and p["v2PortraitReady"] for p in profile_rows),
                      "timedCourses": sum(p["year"] == year and p["timingReady"] for p in profile_rows),
                      "referencesReady": sum(p["year"] == year and p["referenceReady"] for p in profile_rows)}
               for year in sorted({p["year"] for p in profile_rows})}
    audit = {**common, "summary": summary, "byYear": by_year,
             "conditionAuditSummary": condition_audit["summary"],
             "chartIssues": [{"chartId": c["id"], "issues": c["issues"]} for c in portraits.values() if c["issues"]]}
    return charts, courses, audit


def render_report(courses: dict, audit: dict) -> str:
    summary = audit["summary"]
    lines = ["# V2 历史段位谱面与三曲画像", "",
             f'模型版本 `{PORTRAIT_VERSION}`。本批次覆盖 {summary["profiles"]} 组段位、{summary["uniqueChartPortraits"]} 个去重谱面记录；'
             f'{summary["v2ChartPortraits"]} 个谱面具备 V2 定数，{summary["timedChartPortraits"]} 个谱面具备通过音符数核对的 TJA 时长与密度特征。', "",
             f'完整 V2 三曲画像 {summary["v2CoursePortraits"]} 组；完整三曲时序 {summary["timedCourses"]} 组；'
             f'两者同时具备 {summary["v2TimedCoursePortraits"]} 组。条件与本地快照一致且 V2 已对齐的参考模板为 {summary["referencesReady"]} 组。', "",
             "这些数值描述谱面和条件，不是玩家能力、实际合格率或官方段位强度排名。", "",
             "## 年度覆盖", "", "| 年份 | 总组数 | V2 三曲画像 | 三曲时序 | 条件与 V2 均可作参考 |",
             "| --- | --- | --- | --- | --- |"]
    for year, row in audit["byYear"].items():
        lines.append(f'| {year} | {row["profiles"]} | {row["v2Portraits"]} | {row["timedCourses"]} | {row["referencesReady"]} |')
    lines += ["", "## 2026 年画像", "",
              "下表主定数与五项能力采用音符数加权均值，同时保留单曲主定数最高值，避免均值掩盖难曲。缺少任何一曲的 V2 定数时，不对剩余两曲计算整段均值。", "",
              "| 段位 | 主定数均值 | 单曲最高主定数 | 体力 | 手速 | 爆发 | 复合 | 节奏 |",
              "| --- | --- | --- | --- | --- | --- | --- | --- |"]
    selected = [p for p in courses["profiles"] if p["year"] == "2026"]
    for profile in selected:
        agg = profile["aggregate"]
        if agg:
            values = [agg["constants"]["main_constant"]["noteWeightedMean"], agg["constants"]["main_constant"]["max"],
                      *(agg["dimensions"][key]["noteWeightedMean"] for key in ("stamina", "handspeed", "burst", "complex", "rhythm"))]
            lines.append(f'| {profile["grade"]} | ' + " | ".join(f"{v:.3f}" for v in values) + " |")
        else:
            lines.append(f'| {profile["grade"]} | — | — | — | — | — | — | — |')
    lines += ["", "主定数均值不会随段位标签严格递增。例如六段与七段的配曲均值需要结合各自良／可／不可要求解释，不能据此直接判定六段更难。", "",
              "## 2026 年负荷与条件", "",
              "时长为谱面小节时间轴，不是音频文件长度。体力负荷为各曲体力定数乘谱面分钟数的总和，仅作累计负荷代理；尚未考虑曲间休息、局部恢复或人体疲劳。良率是判定约束下界，未包含魂量动态。", "",
              "| 段位 | 三曲谱面秒数 | 体力定数·分钟 | 赤良率下界 | 金良率下界 |",
              "| --- | --- | --- | --- | --- |"]
    for p in selected:
        agg = p["aggregate"]
        load = agg["load"] if agg else {}
        duration_value = p["timingSummary"]["durationSeconds"]
        duration = f'{duration_value:.2f}' if duration_value is not None else "—"
        exposure = f'{load["staminaConstantMinutes"]:.2f}' if load.get("staminaConstantMinutes") is not None else "—"
        ratios = []
        for tier in ("pass", "gold"):
            condition = p["conditions"][tier]
            ratio = (condition.get("judgment") or {}).get("minimumGoodRatio")
            ratios.append(f"{ratio * 100:.3f}%" if ratio is not None and condition.get("precisionFloorInformative") else "未单独确定")
        lines.append(f'| {p["grade"]} | {duration} | {exposure} | {ratios[0]} | {ratios[1]} |')
    lines += ["", "## 数据口径与边界", "",
              "- 每张谱面保留 V2 五项能力与 75%／主／99% 三项定数；它们不是通过概率，精度要求保留在独立条件画像中。",
              "- 三曲均值、峰值、最高值对应歌曲、曲序变化、累计负荷与最大相邻双曲负荷分别保存，没有合成一个段位分数。",
              "- 时序取对应单人难度、达人分支或无分支谱面，核对音符数。P1／P2 不替代单人谱面。不能正确处理的延迟等时间命令会明确标缺失。",
              "- 连打速度分别记录全风船完成、不给风船击打贡献两种条件。有效连打窗口来自曲库时，保留其与 TJA 字面跨度的区别；只有 TJA 数据时明确标作字面跨度。",
              "- 击打数条件先扣除可判定音符的击打贡献，再计算额外长音符需求；额外记录用尽不可预算时的情形。",
              "- 缺少普通难度 V2 的五级、四级，以及有未解析歌曲 ID 的十段，均保留局部数据和缺失标记。",
              "- 历史条件的未核验范围和原有异常继续保留，不能直接混入条件校准样本。", "",
              "## 审计", "", "| 谱面问题 | 条目数 |", "| --- | --- |"]
    for code, count in summary["chartIssueCounts"].items():
        lines.append(f"| `{code}` | {count} |")
    lines += ["", "条目数按去重后的谱面记录统计；同一谱面可以同时缺少定数和时序。", "",
              "完整数据：[谱面画像](charts-v2-v1.json)、[三曲画像](courses-v2-v1.json)、[画像审计](portraits-audit-v1.json)。", "",
              f'构建身份：`{courses["buildIdentity"]}`。JSON 文件保留全部输入与解析实现哈希、TJA 相对路径和文件哈希。旧条件快照保留原样；本批次重新读取当前条件来源和 V2 CSV。', ""]
    return "\n".join(lines)


def save_report(path: Path, body: str, check: bool):
    if check:
        if not path.exists() or path.read_text(encoding="utf-8") != body:
            raise ValueError("generated portrait report differs")
        return
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".portraits-report.", delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(body.encode("utf-8"))
        os.replace(temporary, path)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--songs-dir", type=Path, required=True)
    parser.add_argument("--viewer-data", type=Path, default=REPO / "taiko_viewer/assets/data")
    parser.add_argument("--tja-root", type=Path, required=True)
    parser.add_argument("--work-dir", type=Path, required=True)
    parser.add_argument("--node", required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    work = args.work_dir.resolve()
    if work.is_relative_to(REPO) or not work.is_relative_to(Path("/var/tmp")):
        parser.error("work-dir must be under disk-backed /var/tmp and outside the repository")
    charts, courses, audit = build(args.songs_dir.resolve(), args.viewer_data.resolve(), args.tja_root.resolve(), work, args.node)
    for name, data in (("charts-v2-v1.json", charts), ("courses-v2-v1.json", courses), ("portraits-audit-v1.json", audit)):
        save(args.output_dir / name, data, args.check)
    save_report(args.output_dir / "PORTRAITS.md", render_report(courses, audit), args.check)
    print(json.dumps(audit["summary"], ensure_ascii=False))


if __name__ == "__main__":
    main()
