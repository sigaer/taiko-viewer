"""Year-balanced whole-grade portraits and generated historical-median exams."""
from __future__ import annotations

from collections import defaultdict
import math
from statistics import median

from conditions import compare_gold, normalize_conditions
from portraits import CONSTANTS, DIMENSIONS, aggregate_course
from precision import PRECISION_METRICS, build_precision_model, course_precision, adjusted_accuracy
from performance import scalar_boundary, chart_performance, course_performance, performance_vector
from v1 import build_v1_model, course_v1, distance as v1_distance

HISTORY_POLICY = {
    "minimumHistoryYears": 2, "targetMeanMargin": 0.5, "singleTargetUpperMargin": 0.75,
    "candidateTargetLowerMargin": 1.0, "dimensionPeakMargin": 1.5,
    "minimumFitRadius": 1.5, "rollRole": "condition_generation_only",
    "v1MeanRole": "soft_distance", "dimensionPeakRole": "soft_excess_penalty",
    "difficultyRole": "supported_chart_only",
    "balloonOnlyPassMissingHits": 1, "balloonOnlyGoldMissingHits": 0,
}
METRICS = {"main_constant": (0.0, 0.6), "sub_constant_1": (0.0, 0.8), "sub_constant_2": (0.0, 0.8),
           **{k: (0.15, 1.0) for k in DIMENSIONS},
           "target_rating_pass": (3.0, 0.3), "target_rating_gold": (1.5, 0.3),
           **{f"ability_{k}": (0.6, 0.4) for k in (*DIMENSIONS, "accuracy")},
           "notes": (0.1, 250), "duration": (0.1, 45), "exposure": (0.1, 8)}


def vector(aggregate):
    return {**{k: aggregate["constants"][k]["noteWeightedMean"] for k in CONSTANTS},
            **{k: aggregate["dimensions"][k]["noteWeightedMean"] for k in DIMENSIONS},
            "notes": aggregate["notesTotal"], "duration": aggregate["load"]["durationSeconds"],
            "exposure": aggregate["load"]["staminaConstantMinutes"]}


def year_values(rows, value):
    grouped = defaultdict(list)
    for row in rows:
        grouped[row["profile"]["year"]].append(value(row))
    return [sum(grouped[y]) / len(grouped[y]) for y in sorted(grouped)]


def quality_rejection(chart):
    if not chart.get("v2"):
        return "v2_missing_or_notes_mismatch"
    if chart["timing"]["status"] != "ready":
        return "timing_unavailable"
    if chart["longNotes"]["status"] != "catalog_consistent":
        return "long_note_data_unavailable"
    return None


def judgment_sample(profile, charts=None):
    notes = [s["notes"] for s in profile["songs"]]
    if len(notes) != 3 or any(type(n) is not int or not 0 < n <= 20000 for n in notes):
        return None, "invalid_historical_notes"
    if charts is not None and any(
            "v2_note_count_mismatch" in c.get("issues", [])
            or c.get("timing", {}).get("reason") == "tja_note_count_mismatch"
            or c.get("longNotes", {}).get("reason") == "catalog_note_count_mismatch" for c in charts):
        return None, "historical_note_count_conflict"
    tiers = {}
    for tier in ("pass", "gold"):
        original = profile["tiers"][tier]
        if any(i["code"] == "snapshot_value_conflict" for i in original["issues"]):
            return None, "snapshot_value_conflict"
        raw = {k: v for k, v in original["raw"].items() if k in
               ("soulGaugePercent", "goodCountAtLeast", "okCountLessThan", "badCountLessThan")}
        if "badCountLessThan" not in raw or not any(k in raw for k in ("goodCountAtLeast", "okCountLessThan")):
            return None, "unsupported_historical_judgment_family"
        if any(type(v) is not int for v in raw.values()):
            return None, "historical_judgment_scope_not_scalar"
        normalized = normalize_conditions(raw, notes)
        j = normalized["features"]["judgment"]
        if normalized["status"] == "invalid" or j["minimumGoodRatio"] is None or j["maxBad"] is None:
            return None, "invalid_historical_judgment"
        accuracy = scalar_boundary(normalized)["minimumAccuracyRatio"]
        if not 0.75 <= accuracy <= 1:
            return None, "historical_accuracy_outside_v2_domain"
        tiers[tier] = {"normalized": normalized, "goodRatio": j["minimumGoodRatio"],
                       "minimumAccuracyRatio": accuracy,
                       "badRatio": j["maxBad"] / sum(notes), "gauge": raw.get("soulGaugePercent", 100)}
    if compare_gold(tiers["pass"]["normalized"], tiers["gold"]["normalized"])["status"] != "consistent_under_modeled_scopes":
        return None, "historical_gold_not_stronger"
    return tiers, None


def fit_distance(values, metrics):
    return math.sqrt(sum(spec["weight"] * ((values[k] - spec["center"]) / spec["scale"]) ** 2
                         for k, spec in metrics.items()) / sum(s["weight"] for s in metrics.values()))


def build_grade_model(grade, rows, v1_weight=0.5):
    """Portrait and judgment evidence are admitted independently, never 2026-only."""
    rows = sorted(rows, key=lambda r: r["profile"]["id"])
    if not 0 <= v1_weight <= 1:
        raise ValueError("invalid_matching_weight")
    v1_model = build_v1_model(rows)
    portraits, judgments, audit, roll_rows = [], [], [], []
    for row in rows:
        profile, charts = row["profile"], row["charts"]
        aggregate = aggregate_course(charts) if len(charts) == 3 else None
        ready = aggregate is not None and aggregate["load"]["status"] == "descriptive_proxy"
        entry = {"profileId": profile["id"], "year": profile["year"], "region": profile["region"],
                 "source": profile["source"], "portraitIncluded": ready,
                 "portraitExclusion": None if ready else "incomplete_v2_or_timing",
                 "conditionSnapshotVerified": profile["conditionTemplateReady"]}
        if ready:
            portraits.append({**row, "aggregate": aggregate, "vector": vector(aggregate)})
        conditions, reason = judgment_sample(profile, charts)
        entry.update({"judgmentIncluded": conditions is not None, "judgmentExclusion": reason,
                      "judgmentScopeBasis": "scalar_course_total_assumption_for_historical_statistics"})
        if conditions:
            judgments.append({**row, "judgment": conditions})
            for tier in ("pass", "gold"):
                raw = profile["tiers"][tier]["raw"].get("drumrollCountAtLeast")
                if not isinstance(raw, list) or len(raw) != 3:
                    continue
                rates = []
                for threshold, chart in zip(raw, charts):
                    long = chart["longNotes"]
                    if type(threshold) is int and threshold >= 0 and long["status"] == "catalog_consistent" and long["yellowRollSeconds"] > 0:
                        rates.append(max(0, threshold - long["balloonHits"]) / long["yellowRollSeconds"])
                if rates:
                    roll_rows.append({"profile": profile, "tier": tier, "rate": sum(rates) / len(rates)})
        audit.append(entry)
    portrait_years = sorted({r["profile"]["year"] for r in portraits})
    condition_years = sorted({r["profile"]["year"] for r in judgments})
    if min(len(portrait_years), len(condition_years)) < HISTORY_POLICY["minimumHistoryYears"]:
        raise ValueError(f"insufficient_history_for_{grade}")
    if v1_weight > 0 and v1_model["status"] != "ready":
        raise ValueError(f"insufficient_v1_history_for_{grade}")
    metrics = {}
    for key, (weight, floor) in METRICS.items():
        if key not in portraits[0]["vector"]:
            continue
        annual = year_values(portraits, lambda r: r["vector"][key])
        metrics[key] = {"center": median(annual), "scale": max(floor, (max(annual) - min(annual)) / 2),
                        "min": min(annual), "max": max(annual), "weight": weight}
    precision = build_precision_model(portraits, judgments, metrics)
    # Rank features preserve precision roles without pinning them to song slots.
    for row in portraits:
        row["vector"].update(course_precision(row["charts"], precision)["vector"])
    for key, (weight, floor) in PRECISION_METRICS.items():
        annual = year_values(portraits, lambda r: r["vector"][key])
        metrics[key] = {"center": median(annual), "scale": max(floor, (max(annual) - min(annual)) / 2),
                        "min": min(annual), "max": max(annual), "weight": weight}
    peaks = {k: max(r["aggregate"]["dimensions"][k]["max"] for r in portraits) for k in DIMENSIONS}
    stars = [c["star"] for r in rows for c in r["charts"] if c.get("star") is not None]
    if not stars:
        raise ValueError(f"missing_historical_stars_for_{grade}")
    reference_conditions = {}
    for tier in ("pass", "gold"):
        rates = [r for r in roll_rows if r["tier"] == tier]
        reference_conditions[tier] = {
            "minimumGoodRatio": median(year_values(judgments, lambda r: r["judgment"][tier]["goodRatio"])),
            "maximumBadRatio": median(year_values(judgments, lambda r: r["judgment"][tier]["badRatio"])),
            "minimumAccuracyRatio": median(year_values(judgments, lambda r: r["judgment"][tier]["minimumAccuracyRatio"])),
            "accuracyBoundaryRange": [min(r["judgment"][tier]["minimumAccuracyRatio"] for r in judgments),
                                      max(r["judgment"][tier]["minimumAccuracyRatio"] for r in judgments)],
            "gaugePercent": int(math.floor(median(year_values(judgments, lambda r: r["judgment"][tier]["gauge"])) + 0.5)),
            "yellowHitsPerSecond": median(year_values(rates, lambda r: r["rate"])) if rates else 0,
            "rollYears": sorted({r["profile"]["year"] for r in rates})}
    red, gold = reference_conditions["pass"], reference_conditions["gold"]
    gold["minimumGoodRatio"] = max(gold["minimumGoodRatio"], red["minimumGoodRatio"])
    gold["maximumBadRatio"] = min(gold["maximumBadRatio"], red["maximumBadRatio"])
    gold["gaugePercent"] = max(gold["gaugePercent"], red["gaugePercent"])
    gold["yellowHitsPerSecond"] = max(gold["yellowHitsPerSecond"], red["yellowHitsPerSecond"])
    gold["minimumAccuracyRatio"] = max(gold["minimumAccuracyRatio"], red["minimumAccuracyRatio"])
    judgment_by_id = {r["profile"]["id"]: r["judgment"] for r in judgments}
    for row in portraits:
        own = judgment_by_id.get(row["profile"]["id"])
        targets = {tier: {"minimumAccuracyRatio": own[tier]["minimumAccuracyRatio"],
                          "maximumBadRatio": own[tier]["badRatio"]} for tier in ("pass", "gold")} if own else reference_conditions
        p = course_precision(row["charts"], precision)
        row["vector"].update(performance_vector(course_performance(row["charts"], targets, p)))
    for entry in audit:
        entry["performanceConditionBasis"] = ("own_historical_judgments" if entry["profileId"] in judgment_by_id
                                               else "grade_reference_proxy") if entry["portraitIncluded"] else None
    for key, (weight, floor) in METRICS.items():
        if key in metrics:
            continue
        annual = year_values(portraits, lambda r: r["vector"][key])
        metrics[key] = {"center": median(annual), "scale": max(floor, (max(annual) - min(annual)) / 2),
                        "min": min(annual), "max": max(annual), "weight": weight}
    # Candidate admission uses the grade's target precision, never a fixed 95% gate.
    reference = reference_conditions["pass"]
    ratings = [chart_performance(c, reference["minimumAccuracyRatio"],
                                min(reference["maximumBadRatio"], 1-reference["minimumAccuracyRatio"]))["rating"]
               for r in portraits for c in r["charts"]]
    return {"id": f"nijiiro:history:{grade}", "grade": grade,
            "historyYears": sorted({r["profile"]["year"] for r in rows}), "portraitYears": portrait_years,
            "conditionYears": condition_years, "regions": sorted({r["profile"]["region"] for r in rows}),
            "historyAudit": audit, "metrics": metrics,
            "precisionModel": precision,
            "v1Model": v1_model, "matchingWeights": {"v1": v1_weight, "v2": 1-v1_weight},
            "fitRadius": max(HISTORY_POLICY["minimumFitRadius"], max(fit_distance(r["vector"], metrics) for r in portraits)),
            "performanceMeanRange": [max(0, min(r["vector"]["target_rating_pass"] for r in portraits) - HISTORY_POLICY["targetMeanMargin"]),
                                     max(r["vector"]["target_rating_pass"] for r in portraits) + HISTORY_POLICY["targetMeanMargin"]],
            "candidatePerformanceRange": [max(0, min(ratings) - HISTORY_POLICY["candidateTargetLowerMargin"]),
                                          max(ratings) + HISTORY_POLICY["singleTargetUpperMargin"]],
            "candidateStarRange": [max(1, min(stars) - 1), max(stars)],
            "historicalDifficulties": sorted({c["difficulty"] for r in rows for c in r["charts"]}),
            "dimensionPeakLimits": {k: peaks[k] + HISTORY_POLICY["dimensionPeakMargin"] for k in DIMENSIONS},
            "conditionModel": reference_conditions,
            "semantics": "V1 level and target-accuracy V2 role distances normalized independently; historical star ceiling; equal years; no pass probability claim"}


def candidate_rejection(chart, model):
    if chart["difficulty"] not in ("hard", "oni", "edit"):
        return "unsupported_chart_difficulty"
    if not model["candidateStarRange"][0] <= chart["star"] <= model["candidateStarRange"][1]:
        return "single_chart_star"
    if model["matchingWeights"]["v1"] > 0:
        if not chart.get("v1", {}).get("usable"):
            return "v1_evidence_unavailable"
        if chart["v1"]["constant"] > model["v1Model"]["singleUpper"]+1e-9:
            return "single_chart_v1_level"
    reference = model["conditionModel"]["pass"]
    rating = chart_performance(chart, reference["minimumAccuracyRatio"],
                               min(reference["maximumBadRatio"], 1-reference["minimumAccuracyRatio"]))["rating"]
    if not model["candidatePerformanceRange"][0] <= rating <= model["candidatePerformanceRange"][1]:
        return "single_chart_level"
    return None


def course_distances(charts, model, conditions=None):
    """Ungated distances for honest held-out ranking and request assessment."""
    aggregate = aggregate_course(charts)
    if aggregate is None or aggregate["load"]["status"] != "descriptive_proxy":
        raise ValueError("portrait_incomplete")
    values = vector(aggregate)
    precision = course_precision(charts, model["precisionModel"])
    values.update(precision["vector"])
    conditions = conditions or generate_conditions(charts, model)
    targets = {tier: {"minimumAccuracyRatio": scalar_boundary(conditions["tiers"][tier])["minimumAccuracyRatio"],
                      "maximumBadRatio": (conditions["tiers"][tier]["raw"]["badCountLessThan"]-1) / aggregate["notesTotal"]}
               for tier in ("pass", "gold")}
    performance = course_performance(charts, targets, precision)
    values.update(performance_vector(performance))
    v1_values = course_v1(charts)
    d1 = (v1_distance(v1_values, model["v1Model"]["metrics"])/model["v1Model"]["fitRadius"]
          if v1_values is not None and model["v1Model"]["status"] == "ready" else None)
    d2_base = fit_distance(values, model["metrics"])/model["fitRadius"]
    # Exceeding a historical specialist's peak adds a finite cost. The RMS
    # retains room for one unusual exam role; large/multiple peaks still cost.
    scale = HISTORY_POLICY["dimensionPeakMargin"]
    excess = {k: max(0,aggregate["dimensions"][k]["max"]-model["dimensionPeakLimits"][k]) for k in DIMENSIONS}
    peak_penalty = math.sqrt(sum((v/scale)**2 for v in excess.values())/len(DIMENSIONS))
    d2 = math.hypot(d2_base,peak_penalty)
    return {"v1": d1, "v2": d2, "v1Values": v1_values, "values": values,
            "v2Base": d2_base, "peakPenalty": peak_penalty, "peakExcess": excess,
            "precision": precision, "performance": performance, "aggregate": aggregate}


def evaluate_course(charts, model, conditions=None):
    try:
        scores = course_distances(charts, model, conditions)
    except ValueError as exc:
        if str(exc) == "portrait_incomplete":
            return "portrait_incomplete", None, None
        raise
    aggregate, values = scores["aggregate"], scores["values"]
    singles = [{"chartId":c["id"],"reason":candidate_rejection(c,model)} for c in charts if candidate_rejection(c,model)]
    if singles:
        return "single_chart_peak", {"singleRejections":singles}, aggregate
    weight = model["matchingWeights"]["v1"]
    if weight > 0:
        if scores["v1"] is None:
            return "v1_course_incomplete", None, aggregate
    if not model["performanceMeanRange"][0] <= values["target_rating_pass"] <= model["performanceMeanRange"][1]:
        return "whole_grade_target_level", None, aggregate
    distance = math.sqrt((weight*scores["v1"]**2 if weight else 0)+(1-weight)*scores["v2"]**2)
    fit = {"distance": round(distance, 6), "radius": 1.0,
                  "componentDistances": {"v1": scores["v1"], "v2": scores["v2"]},
                  "softPeakPenalty": scores["peakPenalty"], "peakExcess": scores["peakExcess"],
                  "v2BaseDistance": scores["v2Base"],
                  "matchingWeights": model["matchingWeights"], "v1Values": scores["v1Values"],
                  "values": values, "precision": scores["precision"], "performance": scores["performance"],
                  "basis": "year_balanced_v1_level_and_v2_target_accuracy_roles"}
    return ("whole_grade_distance" if distance > 1 else None), fit, aggregate


def roll_count(rate, chart, tier):
    long = chart["longNotes"]
    if long["yellowRollSeconds"] == 0:
        return max(0, long["balloonHits"] - (1 if tier == "pass" else 0))
    return long["balloonHits"] + math.ceil(rate * long["yellowRollSeconds"] - 1e-9)


def generate_conditions(charts, model):
    notes = sum(c["notes"] for c in charts)
    tiers, adjustments = {}, {}
    precision = course_precision(charts, model["precisionModel"])
    for tier in ("pass", "gold"):
        target = model["conditionModel"][tier]
        accuracy = adjusted_accuracy(precision, model["precisionModel"], tier,
                                     target["minimumAccuracyRatio"], target["accuracyBoundaryRange"])
        if tier == "gold":
            accuracy = max(accuracy, adjustments["pass"]["requestedAccuracyRatio"])
        bad = min(math.floor((1-accuracy)*notes + 1e-9), int(math.floor(target["maximumBadRatio"] * notes + 0.5)))
        if tier == "gold":
            bad = min(bad, tiers["pass"]["raw"]["badCountLessThan"] - 1)
        good = min(notes, max(0, math.ceil((2 * accuracy - 1) * notes + bad - 1e-9)))
        if tier == "gold":
            good = max(good, tiers["pass"]["raw"]["goodCountAtLeast"])
            bad = min(bad, notes - good)
        ratio = good / notes
        adjustments[tier] = {"baselineGoodRatio": target["minimumGoodRatio"], "adjustedGoodRatio": ratio,
                             "changePercentagePoints": (ratio - target["minimumGoodRatio"]) * 100,
                             "baselineAccuracyRatio": target["minimumAccuracyRatio"],
                             "requestedAccuracyRatio": accuracy,
                             "historicalAccuracyBoundaryRange": target["accuracyBoundaryRange"],
                             "baselineGoodCountAtLeast": math.ceil(target["minimumGoodRatio"] * notes - 1e-9),
                             "generatedGoodCountAtLeast": good}
        raw = {"soulGaugePercent": target["gaugePercent"], "goodCountAtLeast": good,
               "badCountLessThan": bad + 1,
               "drumrollCountAtLeast": [roll_count(target["yellowHitsPerSecond"], c, tier) for c in charts]}
        conditions = normalize_conditions(raw, [c["notes"] for c in charts])
        if conditions["status"] == "invalid":
            raise ValueError("invalid_generated_grade_conditions")
        conditions["status"] = "generated_unvalidated"
        conditions["features"]["comprehensiveAccuracy"] = scalar_boundary(conditions)
        adjustments[tier]["minimumAccuracyRatio"] = scalar_boundary(conditions)["minimumAccuracyRatio"]
        conditions["issues"] = [i for i in conditions["issues"] if i["code"] != "scope_unverified"]
        for rule in conditions["rules"]:
            rule["scopeBasis"] = "historical_grade_generated"
            rule["snapshotVerified"] = False
            if rule["metric"] == "drumroll":
                rule["initiallySatisfied"] = rule["threshold"] == 0
        conditions["target"] = {**target, "minimumGoodRatio": ratio,
                                "baselineMinimumGoodRatio": target["minimumGoodRatio"],
                                "minimumAccuracyRatio": scalar_boundary(conditions)["minimumAccuracyRatio"],
                                "requestedMinimumAccuracyRatio": accuracy,
                                "baselineMinimumAccuracyRatio": target["minimumAccuracyRatio"]}
        conditions["conditionYears"] = model["conditionYears"]
        tiers[tier] = conditions
    comparison = compare_gold(tiers["pass"], tiers["gold"])
    if comparison["status"] != "consistent_under_modeled_scopes":
        raise ValueError("generated_gold_not_stronger")
    initial_gold = [{"scope": "song", "songIndex": i + 1, "grade": "gold"}
                    for i, value in enumerate(tiers["gold"]["raw"]["drumrollCountAtLeast"]) if value == 0]
    return {"tiers": tiers, "goldComparison": comparison, "initialDrumrollGrades": initial_gold,
            "precision": precision, "precisionAdjustment": adjustments,
            "precisionCalibrationStatus": model["precisionModel"]["status"],
            "precisionPairedYears": model["precisionModel"]["pairedYears"],
            "basis": "historical_bounded_comprehensive_accuracy" if model["precisionModel"]["status"] == "paired_proxy"
            else "historical_medians_precision_pairing_unavailable"}
