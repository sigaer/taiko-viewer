"""Auditable precision-pressure proxies, not predictions of player judgments."""
from __future__ import annotations

from collections import defaultdict
import math
from statistics import median


PRECISION_POLICY = {
    "dimensionWeights": {"rhythm": 0.75, "complex": 0.25},
    "logSensitivity": 0.2,
    "pressureBounds": [0.5, 2.0],
    "minimumPairedYears": 2,
    "semantics": "engineering proxy; no observed-player-error calibration",
}
PRECISION_METRICS = {
    "precisionMean": (0.8, 0.1),
    "precisionLow": (0.4, 0.15),
    "precisionMiddle": (0.4, 0.15),
    "precisionHigh": (0.4, 0.15),
    "precisionConcentration": (0.3, 0.05),
}


def annual_values(rows, value):
    grouped = defaultdict(list)
    for row in rows:
        grouped[row["year"]].append(value(row))
    return [math.fsum(grouped[year]) / len(grouped[year]) for year in sorted(grouped)]


def course_precision(charts, spec):
    """Keep a hard precision song visible even when course means are equal."""
    low, high = spec["policy"]["pressureBounds"]
    weights = spec["policy"]["dimensionWeights"]
    songs = []
    for index, chart in enumerate(charts, 1):
        z = math.fsum(weight * (chart["v2"]["dimensions"][key] - spec["dimensions"][key]["center"])
                      / spec["dimensions"][key]["scale"] for key, weight in weights.items())
        exponent = max(math.log(low), min(math.log(high), spec["policy"]["logSensitivity"] * z))
        pressure = math.exp(exponent)
        songs.append({"songIndex": index, "chartId": chart.get("id"), "sourceId": chart["sourceId"],
                      "notes": chart["notes"], "pressure": pressure})
    mass = math.fsum(s["notes"] * s["pressure"] for s in songs)
    mean = mass / sum(s["notes"] for s in songs)
    for song in songs:
        song["relativeErrorBudgetShare"] = song["notes"] * song["pressure"] / mass
    ordered = sorted(s["pressure"] for s in songs)
    return {"mean": mean, "songs": songs,
            "vector": {"precisionMean": mean, "precisionLow": ordered[0],
                       "precisionMiddle": ordered[1], "precisionHigh": ordered[2],
                       "precisionConcentration": max(s["relativeErrorBudgetShare"] for s in songs)},
            "semantics": "relative pressure and budget allocation only; not predicted OK counts or per-song exams"}


def build_precision_model(portraits, judgments, metrics):
    spec = {"policy": PRECISION_POLICY,
            "dimensions": {key: {"center": metrics[key]["center"], "scale": metrics[key]["scale"]}
                           for key in PRECISION_POLICY["dimensionWeights"]}}
    by_id = {r["profile"]["id"]: r for r in judgments}
    samples = []
    for row in portraits:
        profile = row["profile"]
        paired = by_id.get(profile["id"])
        if paired is None:
            continue
        pressure = course_precision(row["charts"], spec)
        samples.append({"profileId": profile["id"], "year": profile["year"], "region": profile["region"],
                        "pressure": pressure,
                        "tiers": {tier: {"goodRatio": paired["judgment"][tier]["goodRatio"],
                                         "minimumAccuracyRatio": paired["judgment"][tier]["minimumAccuracyRatio"],
                                         "accuracyLossPerPressure": (1 - paired["judgment"][tier]["minimumAccuracyRatio"])
                                         / pressure["mean"]} for tier in ("pass", "gold")}})
    years = sorted({s["year"] for s in samples})
    ready = len(years) >= PRECISION_POLICY["minimumPairedYears"]
    spec.update({"status": "paired_proxy" if ready else "insufficient_paired_history",
                 "pairedYears": years, "samples": samples,
                 "calibration": {tier: {"accuracyLossPerPressure": median(annual_values(
                     samples, lambda s: s["tiers"][tier]["accuracyLossPerPressure"]))}
                     for tier in ("pass", "gold")} if ready else {}})
    return spec


def adjusted_accuracy(precision, spec, tier, baseline, bounds):
    if spec["status"] != "paired_proxy":
        return baseline
    loss = spec["calibration"][tier]["accuracyLossPerPressure"] * precision["mean"]
    return max(bounds[0], min(bounds[1], 1 - loss))
