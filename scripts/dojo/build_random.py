#!/usr/bin/env python3
"""Build multi-year grade models, full candidate pools and request-time audits."""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import date
import hashlib
import json
from pathlib import Path
import subprocess
import time

from availability import candidate_availability, fetch_listing
from build import build as build_conditions, digest, load_json, save
from build_portraits import REPO, MAX_TJA_BYTES, prepare_timeline, save_report, v2_catalog
from history import build_grade_model, candidate_rejection, quality_rejection
from portraits import chart_portrait, number
from random_dan import POLICY, VERSION, audit_grade, draw_from_catalog
from v1 import v1_catalog, join_v1
from backtest import calibrate_matching

GRADES = ("初段", "三段", "五段", "七段", "八段", "九段", "玄人", "達人")
COURSE_INDEX = {"hard": 2, "oni": 3, "edit": 4}


class Timelines:
    def __init__(self, root, helper, node):
        self.root, self.helper, self.node = root, helper, node
        self.cache, self.sources = {}, {}
        self.started = time.monotonic()

    def read(self, meta, course):
        if time.monotonic() - self.started > 600:
            raise ValueError("catalog enrichment exceeds ten-minute deadline")
        relative = meta.get("tja_path")
        path = (self.root / str(relative or "")).resolve()
        if not relative or not path.is_relative_to(self.root) or not path.is_file():
            return {"status": "unavailable", "reason": "tja_path_unavailable"}, None
        relative = path.relative_to(self.root).as_posix()
        if relative not in self.cache:
            if len(self.cache) >= POLICY["maxCandidateCharts"]:
                raise ValueError("catalog TJA file limit")
            if path.stat().st_size > MAX_TJA_BYTES:
                self.cache[relative] = {"_error": "tja_size_limit"}
            else:
                data = path.read_bytes()
                self.sources[relative] = hashlib.sha256(data).hexdigest()
                try:
                    process = subprocess.run([self.node, "--max-old-space-size=256", str(self.helper)],
                                             input=data.decode("utf-8-sig"), capture_output=True, text=True, timeout=10)
                    self.cache[relative] = json.loads(process.stdout) if process.returncode == 0 and len(process.stdout) <= 128 * 1024 else {"_error": "tja_parser_failed"}
                except (UnicodeDecodeError, subprocess.TimeoutExpired, json.JSONDecodeError):
                    self.cache[relative] = {"_error": "tja_decode_timeout_or_output_error"}
        result = self.cache[relative]
        return result.get(course, {"status": "unavailable", "reason": result.get("_error", "tja_course_missing")}), relative


def build(args):
    started = time.monotonic()
    conditions, _ = build_conditions(args.songs_dir, args.viewer_data)
    files = {(args.viewer_data if r["role"] == "snapshot" else args.songs_dir) / r["file"]: r["sha256"] for r in conditions["sourceManifest"]}
    song_file = args.songs_dir / "song_data.json"
    files[song_file] = digest(song_file)
    if song_file.stat().st_size > 8 * 1024 * 1024:
        raise ValueError("song catalog size limit")
    songs = json.loads(song_file.read_text(encoding="utf-8"))
    metadata = {s["id"]: s for s in songs}
    if len(metadata) != len(songs):
        raise ValueError("duplicate song identity")
    if args.refresh_availability:
        listing = fetch_listing(songs, args.as_of, args.work_dir)
        listing["catalogSha256"] = files[song_file]
        if digest(song_file) != files[song_file]:
            raise ValueError("catalog changed while matching official availability")
        save(args.availability, listing, False)
    listing = load_json(args.availability)
    if listing.get("schemaVersion") != "dojo-jp-availability-v1" or listing.get("region") != "jp" or listing.get("platform") != "nijiiro_arcade":
        raise ValueError("unsupported availability evidence")
    if listing.get("catalogSha256") != files[song_file]:
        raise ValueError("availability belongs to another catalog; refresh evidence explicitly")
    date.fromisoformat(listing["asOf"])
    files[args.availability] = digest(args.availability)
    listed = {r["songId"]: r for r in listing["songs"]}
    if len(listed) != len(listing["songs"]):
        raise ValueError("duplicate official song match")
    v2 = v2_catalog(args.songs_dir / "constants_id_v2.csv")
    v1_file = args.songs_dir / "rating_structured_with_ids.json"
    files[v1_file] = digest(v1_file)
    reference_file = REPO / "docs/random-dan/v1-reference-v1.json"
    files[reference_file] = digest(reference_file)
    v1, v1_audit = v1_catalog(v1_file,metadata,load_json(reference_file))
    helper, implementation = prepare_timeline(args.work_dir, args.node)
    for name in ("availability.py", "performance.py", "precision.py", "v1.py", "backtest.py", "history.py", "random_dan.py", "build_random.py", "draw_random.py"):
        implementation.append({"file": name, "sha256": digest(Path(__file__).with_name(name))})
    implementation.append({"file": "taiko_viewer/utils/rtCalculator.ts", "sha256": digest(REPO / "taiko_viewer/utils/rtCalculator.ts")})
    timelines = Timelines(args.tja_root, helper, args.node)
    portraits = {}

    def enrich(source):
        key = f'{source["sourceId"]}:{source["difficulty"]}:{source["notes"]}'
        if source["sourceId"] == -1:
            key = "unresolved:" + source["title"] + ":" + key
        if key not in portraits:
            if len(portraits) >= POLICY["maxCandidateCharts"]:
                raise ValueError("catalog portrait limit")
            meta = metadata.get(source["sourceId"])
            timing, relative = timelines.read(meta or {}, source["difficulty"])
            portrait = chart_portrait(source, meta, v2.get((source["sourceId"], source["difficulty"])), timing)
            index = COURSE_INDEX.get(source["difficulty"])
            star = number((meta or {}).get(f"level_{index + 1}")) if index is not None else None
            portrait.update({"id": key, "title": (meta or {}).get("song_name_jp") or source["title"],
                             "star": int(star) if star is not None and star.is_integer() and 1 <= star <= 10 else None,
                             "tjaSource": {"path": relative, "sha256": timelines.sources.get(relative)} if relative else None})
            portrait["v1"] = join_v1(portrait,v1)
            portraits[key] = portrait
        return portraits[key]

    historical = [p for p in conditions["profiles"] if p["grade"] in GRADES]
    rows = [{"profile": p, "charts": [enrich(s) for s in p["songs"]]} for p in historical]
    validation = calibrate_matching(rows,GRADES)
    models = {grade: build_grade_model(grade, [r for r in rows if r["profile"]["grade"] == grade],
                                      v1_weight=validation["selectedV1Weight"]) for grade in GRADES}
    fast_pool, rejections = [], Counter()
    for (song_id, course), constants in sorted(v2.items()):
        if course not in COURSE_INDEX or not constants or song_id not in metadata:
            continue
        song = metadata[song_id]
        reason = candidate_availability(song, listed.get(song_id), course, listing["asOf"])
        if reason:
            rejections[reason] += 1
            continue
        index = COURSE_INDEX[course]
        combos = song.get("max_combo", [])
        if len(combos) <= index or number(combos[index]) != constants["notes"]:
            rejections["catalog_v2_note_mismatch"] += 1
            continue
        star = number(song.get(f"level_{index + 1}"))
        if star is None or not star.is_integer() or not 1 <= star <= 10:
            rejections["catalog_star_invalid"] += 1
            continue
        chart = {"sourceId": song_id, "difficulty": course, "notes": constants["notes"], "v2": constants,
                 "title": song.get("song_name_jp") or song.get("song_name"), "star": int(star)}
        chart["v1"] = join_v1(chart,v1)
        if not chart["v1"]["usable"]:
            rejections["v1_"+chart["v1"]["status"]] += 1
            continue
        if all(candidate_rejection(chart, model) for model in models.values()):
            rejections["outside_all_grade_single_chart_ranges"] += 1
            continue
        fast_pool.append(chart)
    ready = []
    for source in fast_pool:
        chart = enrich(source)
        reason = quality_rejection(chart)
        if reason:
            rejections[reason] += 1
            continue
        chart["availability"] = {"region": "jp", "asOf": listing["asOf"], "source": listed[chart["sourceId"]]["source"], "unlock": listed[chart["sourceId"]]["unlock"]}
        ready.append(chart)
    ready.sort(key=lambda c: c["id"])
    entries, trials = {}, []
    for grade, model in models.items():
        candidates = [c for c in ready if candidate_rejection(c, model) is None]
        entries[model["id"]] = {"model": model, "candidateChartIds": [c["id"] for c in candidates]}
        trials.append(audit_grade(model, candidates, args.seed))
    manifest = [*conditions["sourceManifest"], {"file": song_file.name, "sha256": files[song_file]},
                {"file": v1_file.name, "sha256": files[v1_file]},
                {"file": reference_file.name, "role": "v1_reference", "sha256": files[reference_file]},
                {"file": args.availability.name, "sha256": files[args.availability]}]
    tja_manifest = [{"path": k, "sha256": v} for k, v in sorted(timelines.sources.items())]
    identity = hashlib.sha256(json.dumps([manifest, implementation, tja_manifest, POLICY, args.seed], sort_keys=True).encode()).hexdigest()
    common = {"modelVersion": VERSION, "buildIdentity": identity, "seed": args.seed,
              "availabilityAsOf": listing["asOf"], "sourceManifest": manifest, "implementationManifest": implementation}
    runtime = {**common, "schemaVersion": "dojo-random-runtime-v2", "policy": POLICY, "charts": ready, "gradeModels": entries,
               "semantics": "multi-year whole-grade models and chart pools; no per-position templates or precomputed combinations"}
    checks = []
    for model_id in entries:
        outcomes, attempts, distinct, first_songs = Counter(), [], set(), set()
        for index in range(50):
            seed = hashlib.sha256(json.dumps([args.seed, "request", index]).encode()).hexdigest()
            result = draw_from_catalog(runtime, model_id, seed)
            outcomes[result["status"]] += 1
            attempts.append(result["attempts"])
            if result["course"]:
                distinct.add(tuple(result["course"]["chartIds"]))
                first_songs.add(result["course"]["chartIds"][0].split(":")[0])
        checks.append({"templateId": model_id, "requests": 50, "outcomes": dict(sorted(outcomes.items())),
                       "distinctCombinations": len(distinct), "distinctFirstSongs": len(first_songs),
                       "maxAttempts": max(attempts), "meanAttempts": round(sum(attempts) / len(attempts), 2)})
    if time.monotonic() - started > 720:
        raise ValueError("history build exceeds twelve-minute deadline")
    if any(digest(p) != fingerprint for p, fingerprint in files.items()) or any(
            digest(args.tja_root / p) != fingerprint for p, fingerprint in timelines.sources.items()):
        raise ValueError("sources changed during historical grade build")
    pool = {**common, "tjaSources": tja_manifest, "charts": sorted(portraits.values(), key=lambda c: c["id"])}
    profiles = [{"id": r["profile"]["id"], "year": r["profile"]["year"], "region": r["profile"]["region"],
                 "chartIds": [c["id"] for c in r["charts"]]} for r in rows]
    model_data = {**common, "models": list(models.values()), "historicalProfiles": profiles}
    trial_data = {**common, "policy": POLICY, "trials": trials,
                  "semantics": "bounded diagnostic samples; acceptedInSample is not a feasible-combination inventory"}
    audit = {**common, "summary": {"historicalProfiles": len(rows), "officialMatchedSongs": len(listed),
             "enrichedCharts": len(portraits), "readyCandidateCharts": len(ready),
             "diagnosticAttempts": sum(t["examined"] for t in trials), "acceptedInSample": sum(t["acceptedInSample"] for t in trials)},
             "poolRejections": dict(sorted(rejections.items())), "requestChecks": checks,
             "v1SourceAudit": v1_audit, "matchingValidation": validation,
             "historyCoverage": [{"grade": m["grade"], "portraitYears": m["portraitYears"], "conditionYears": m["conditionYears"]} for m in models.values()]}
    return pool, trial_data, audit, runtime, model_data


def report(pool, trials, audit, model_data):
    charts = {c["id"]: c for c in pool["charts"]}
    models = {m["grade"]: m for m in model_data["models"]}
    lines = ["# 历年综合水平随机段位实验", "", f'模型 `{VERSION}`，种子 `{trials["seed"]}`，当前曲库收录证据日期 {trials["availabilityAsOf"]}。', "",
             "目标为历年同段位的整段综合水平。每年权重相同，三首曲子共用候选池，允许能力互补、曲序变化和历年原曲入选；没有逐位置复刻、前缀负荷门槛或每位置 40 首的截断。", "",
             "历史记录包含 jp、cn、default 和地区未注明的来源，保留各自标签，不能视为所有年份均已核验的日版标准。当前候选仍要求日文官方曲目表唯一匹配、NAC 在架且无已知解锁要求。", "",
             "画像与条件分别准入：谱面缺失时不猜测定数；条件有已知快照数值冲突时不用于条件统计。旧年标量条件按整段范围作统计假设，均保留未核验标记；不会伪装成官方核验结果。", "",
             "V1 均值通过归一化距离参与软评分，历史均值区间只作描述；单曲上限仍保留。V2 单项超过历史峰值参考带时，按超出量计算有限惩罚并纳入整段距离，不直接否决专门考察曲。V1 与 V2 距离各自归一化，按嵌套留出年份选择权重，不混加原始定数。星级上限取实际历史最高值，不额外加星；鬼／里／难不要求该段位曾使用过，仍须有对应难度的有效数据。", "",
             "V1 与星级相等且未经核对的旧记录无法排除导入时星级兜底，保留原值但不作为独立证据；已核对的六首初段曲保留来源参考，数值须与导入值、音符及星级一致。缺失、音符数冲突或来源身份不符不以零补齐。本轮仅纳入具备可用 V1、V2 的候选，覆盖限制见审计。历史难谱保留星级证据，但现有 V1 数据仅含鬼／里，未伪造难谱 V1。", "",
             "## 历史覆盖与段位中心", "", "| 段位 | V1 年份 | V2 画像年份 | 条件年份 | V1 均值中心 | 赤目标 V2 评分中心 | 赤历史综合精度 | 金历史综合精度 |", "| --- | --- | --- | --- | --- | --- | --- | --- |"]
    for grade, model in models.items():
        lines.append(f'| {grade} | {", ".join(model["v1Model"]["years"])} | {", ".join(model["portraitYears"])} | {", ".join(model["conditionYears"])} | {model["v1Model"]["metrics"]["mean"]["center"]:.3f} | {model["metrics"]["target_rating_pass"]["center"]:.3f} | {model["conditionModel"]["pass"]["minimumAccuracyRatio"]*100:.3f}% | {model["conditionModel"]["gold"]["minimumAccuracyRatio"]*100:.3f}% |')
    lines += ["", "综合精度＝(良＋0.5×可)／总音符；纯良率＝良／总音符。表中为判定条件的最低边界，不模拟魂量、连段或实际玩家表现。没有独立良／可要求的旧年记录不推导精度目标。", "",
              "V2 部分使用各自赤／金目标综合精度下的评分与赤条件下六项能力评分。使用现有 Viewer V2 分段公式：90% 及以下使用低档定数，90%—95% 过渡到主定数，95%—100% 过渡到高档定数；不把 75／95／99 标签直接线性插值。原始三档定数保留作描述，不单独评分或设硬范围；原始五维仅作低权重辅助。", "",
              "整段可数预算按音符量与精度压力分配，不可按音符量分配；分配保留整段综合精度，并将各曲代理精度限制在 V2 支持的 75%—100%。这是比较用的预算分配，不是逐曲条件或预测出可。缺少可用历史条件的完整画像按段位参考条件估算，审计中标为 grade_reference_proxy。", "",
              "精度压力使用节奏难 0.75、复合 0.25 的历史标准化加权值，按 exp(0.2×加权值) 转为 0.5–2.0 的相对压力。该系数是显式工程参数，没有真实玩家成绩校准。单曲压力的低／中／高值及整段均值、最大贡献份额一起参与软评分，保留精度曲的考察作用，不要求固定曲序或强制一首精度曲。", "",
              "条件联动改为综合精度损失：(1−历史判定边界综合精度)／整段压力，年内平均再取年度中位数。调整后的精度边界限制在该段位有效历史条件的范围，整数取整最多增加半个音符的综合精度。再按不可预算反推良数，保留赤金强弱关系。这样初段不再因较低节奏压力被抬到历史范围外。", "",
              "连打仅负责生成条件：无气球、无黄条初始金合格；仅有气球时赤 B−1／金 B；有黄条时按历史代表秒速换算。", ""]
    validation = audit["matchingValidation"]
    lines += ["## 留出年份比较", "", f'共同可比历史记录 {validation["commonCases"]} 组；最终训练使用 V1 权重 {validation["selectedV1Weight"]:.2f}、V2 权重 {1-validation["selectedV1Weight"]:.2f}。下表混合方案的外层预测使用内层选择权重，未用外层年份调权。', "",
              "| 方法 | 无星级门槛的段位识别 | 共用历史星级门槛的段位识别 |", "| --- | --- | --- |"]
    for arm,label in (("v1_only","仅 V1"),("v2_only","仅 V2"),("hybrid","混合")):
        a,b=validation["withoutStarGate"][arm],validation["withSharedStarGate"][arm]
        lines.append(f'| {label} | {a["correct"]}/{a["total"]}（{a["accuracy"]*100:.2f}%） | {b["correct"]}/{b["total"]}（{b["accuracy"]*100:.2f}%） |')
    lines += ["", "识别仅比较本轮支持的八个段位，未模拟真实过段概率。重复出现的历史歌曲仍可留在其他年份训练中；当前定数也不是各年的历史快照。排除项、逐段结果和完整嵌套划分见审计中的 matchingValidation。", ""]
    for trial in trials["trials"]:
        model = models[trial["grade"]]
        lines += [f'## {trial["grade"]}', "", f'共用候选池 {trial["candidateCharts"]} 张谱面、{trial["candidateSongs"]} 首歌曲。抽查 {trial["examined"]} 个有序组合，{trial["acceptedInSample"]} 个通过，比例 {trial["sampleAcceptanceRatio"]*100:.2f}%；通过样本覆盖 {trial["acceptedSampleSongCoverage"]} 首歌。这些是抽查统计，不是全部可用组合数量。', "",
                  "| 历史记录 | 画像采用 | 条件采用 | 备注 |", "| --- | --- | --- | --- |"]
        for row in model["historyAudit"]:
            notes = "; ".join(v for v in (row["portraitExclusion"], row["judgmentExclusion"], None if row["conditionSnapshotVerified"] else "条件范围未完全核验") if v)
            lines.append(f'| {row["year"]} / {row["region"]} | {"是" if row["portraitIncluded"] else "否"} | {"是" if row["judgmentIncluded"] else "否"} | {notes or "—"} |')
        precision = model["precisionModel"]
        lines += ["", f'精度配对校准状态 `{precision["status"]}`；采用年份：{", ".join(precision["pairedYears"])}。', "",
                  "| 档位 | 纯良率范围 | 综合精度边界范围 | 相对纯良率基准调整／百分点 | 放宽／收紧样本数 |",
                  "| --- | --- | --- | --- | --- |"]
        for tier, label in (("pass", "赤"), ("gold", "金")):
            stats = trial["precisionConditionRanges"][tier]
            if stats["minimumGoodRatio"] is not None:
                lines.append(f'| {label} | {stats["minimumGoodRatio"]*100:.2f}%–{stats["maximumGoodRatio"]*100:.2f}% | {stats["minimumAccuracyRatio"]*100:.2f}%–{stats["maximumAccuracyRatio"]*100:.2f}% | {stats["minimumChangePercentagePoints"]:+.2f}–{stats["maximumChangePercentagePoints"]:+.2f} | {stats["relaxed"]}／{stats["tightened"]} |')
        for index, sample in enumerate(trial["samples"], 1):
            lines += ["", f"### 抽查示例 {index}", "", "| 曲序 | 歌曲 | 难度 | 星级 | V1 定数 | V2 主定数 |", "| --- | --- | --- | --- | --- | --- |"]
            for slot, key in enumerate(sample["chartIds"], 1):
                c = charts[key]
                lines.append(f'| {slot} | {c["title"].replace("|", "／")}（ID {c["sourceId"]}） | {c["difficulty"]} | {c["star"]} | {c["v1"]["constant"]:.2f} | {c["v2"]["constants"]["main_constant"]:.3f} |')
            precision = sample["conditions"]["precision"]
            lines += ["", f'整段相对精度压力 {precision["mean"]:.3f}。', "",
                      "| 曲序 | 节奏难 | 复合 | 相对精度压力 | 非良预算贡献份额 |", "| --- | --- | --- | --- | --- |"]
            for song in precision["songs"]:
                dimensions = charts[song["chartId"]]["v2"]["dimensions"]
                lines.append(f'| {song["songIndex"]} | {dimensions["rhythm"]:.3f} | {dimensions["complex"]:.3f} | {song["pressure"]:.3f} | {song["relativeErrorBudgetShare"]*100:.1f}% |')
            aggregate = sample["aggregate"]
            lines += ["", f'整段 V1 均值 {sample["fit"]["v1Values"]["mean"]:.3f}，V2 主定数音符加权均值 {aggregate["constants"]["main_constant"]["noteWeightedMean"]:.3f}，归一化综合距离 {sample["fit"]["distance"]:.3f} / {sample["fit"]["radius"]:.3f}；总音符 {aggregate["notesTotal"]}，谱面总秒数 {aggregate["load"]["durationSeconds"]:.2f}。', "",
                      "| 档位 | 魂量 | 良≥ | 不可< | 纯良率 | 综合精度边界 | 目标 V2 评分 | 逐曲连打≥ |", "| --- | --- | --- | --- | --- | --- | --- | --- |"]
            for tier, label in (("pass", "赤"), ("gold", "金")):
                raw = sample["conditions"]["tiers"][tier]["raw"]
                a = sample["conditions"]["precisionAdjustment"][tier]
                lines.append(f'| {label} | {raw["soulGaugePercent"]}% | {raw["goodCountAtLeast"]} | {raw["badCountLessThan"]} | {a["adjustedGoodRatio"]*100:.2f}% | {a["minimumAccuracyRatio"]*100:.2f}% | {sample["fit"]["performance"][tier]["rating"]:.3f} | {raw["drumrollCountAtLeast"]} |')
            lines += ["", "| 档位 | 原历史基准良数 | 联动后良数 | 良率调整／百分点 |", "| --- | --- | --- | --- |"]
            for tier, label in (("pass", "赤"), ("gold", "金")):
                a = sample["conditions"]["precisionAdjustment"][tier]
                lines.append(f'| {label} | {a["baselineGoodCountAtLeast"]} | {a["generatedGoodCountAtLeast"]} | {a["changePercentagePoints"]:+.3f} |')
            initial = sample["conditions"]["initialDrumrollGrades"]
            if initial:
                lines += ["", '连打项初始金合格：第 ' + "、".join(str(r["songIndex"]) for r in initial) + " 曲。其他条件单独判定。"]
        lines.append("")
    lines += ["## 即时请求验证", "", "| 段位 | 请求数 | 成功数 | 不同组合数 | 不同第一曲数 | 平均尝试数 | 最多尝试数 |", "| --- | --- | --- | --- | --- | --- | --- |"]
    for check in audit["requestChecks"]:
        lines.append(f'| {check["templateId"].split(":")[-1]} | {check["requests"]} | {check["outcomes"].get("sampled", 0)} | {check["distinctCombinations"]} | {check["distinctFirstSongs"]} | {check["meanAttempts"]:.2f} | {check["maxAttempts"]} |')
    lines += ["", "运行资料只含段位分布及谱面池。每次请求即时随机抽取三张不同歌曲的谱面，再检验整段水平、生成条件；最多尝试 4,096 次。达到次数上限与穷尽确认无解分别返回不同状态，不自动放宽阈值。", "",
              "`generated_unvalidated`、`snapshotVerified=false` 表示统计生成条件；没有模拟魂量动态、人体疲劳或真实过段概率。网页/API 尚未接入。", "",
              "数据：[历年模型](grade-models-v1.json)、[谱面画像](random-candidates-v1.json)、[抽查示例](random-trials-v1.json)、[审计](random-audit-v1.json)、[即时抽选资料](random-runtime-v1.json)。", "",
              f'构建身份：`{trials["buildIdentity"]}`。', ""]
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("songs-dir", "tja-root", "work-dir", "output-dir", "availability"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--viewer-data", type=Path, default=REPO / "taiko_viewer/assets/data")
    parser.add_argument("--node", required=True)
    parser.add_argument("--seed", default="20261112")
    parser.add_argument("--refresh-availability", action="store_true")
    parser.add_argument("--as-of")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    for key in ("songs_dir", "tja_root", "work_dir", "output_dir", "availability", "viewer_data"):
        setattr(args, key, getattr(args, key).resolve())
    if args.work_dir.is_relative_to(REPO) or not args.work_dir.is_relative_to(Path("/var/tmp")):
        parser.error("work-dir must be under disk-backed /var/tmp outside repository")
    if not 1 <= len(args.seed) <= 128 or args.refresh_availability and (args.check or not args.as_of):
        parser.error("seed limit 1–128; refresh requires as-of and cannot combine check")
    args.work_dir.mkdir(parents=True, exist_ok=True)
    pool, trials, audit, runtime, models = build(args)
    for name, data in (("random-candidates-v1.json", pool), ("random-trials-v1.json", trials),
                       ("random-audit-v1.json", audit), ("random-runtime-v1.json", runtime), ("grade-models-v1.json", models)):
        save(args.output_dir / name, data, args.check)
    save(args.output_dir / "hybrid-backtest-v8.json",
         {"modelVersion": VERSION, "buildIdentity": runtime["buildIdentity"], **audit["matchingValidation"]}, args.check)
    save_report(args.output_dir / "RANDOM-TRIALS.md", report(pool, trials, audit, models), args.check)
    print(json.dumps({"summary": audit["summary"], "historyCoverage": audit["historyCoverage"], "requestChecks": audit["requestChecks"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
