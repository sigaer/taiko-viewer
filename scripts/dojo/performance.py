"""Target-accuracy V2 evaluation, ported from Viewer utils/rtCalculator.ts.

This compares modeled achievement requirements, not player pass probabilities.
The 75/95/99 labels are not linearly interpolated: the existing RT kernel uses
the low constant up to 90%, transitions to main at 95%, then to high at 100%.
"""
from __future__ import annotations

import math

PERFORMANCE_POLICY = {
    "kernel": "viewer-v2-center-20261010",
    "accuracyFormula": "(good + 0.5 * ok) / notes",
    "minimumSupportedAccuracy": 0.75,
    "allocation": "precision-weighted OK; proportional BAD; per-song accuracy >= 75%",
    "conditionEnvelope": "historical judgment-boundary comprehensive accuracy; one-count rounding only",
}


def scalar_boundary(normalized):
    """Joint minimum accuracy for the admitted scalar judgment family only."""
    if any(r["scope"] == "song" for r in normalized["rules"] if r["metric"] in ("good", "ok", "bad")):
        raise ValueError("scalar_accuracy_requires_course_judgments")
    features = normalized["features"]
    j, notes = features["judgment"], features["notesTotal"]
    if not set(j.get("explicitMetrics", ())) & {"good", "ok"}:
        return None  # No explicit precision exam: never infer one from misses.
    good = j["minimumGood"]
    bad = min(j["maxBad"], notes - good)
    return {"minimumAccuracyRatio": (notes + good - bad) / (2 * notes),
            "good": good, "ok": notes - good - bad, "bad": bad, "notes": notes,
            "scope": "judgment_constraints_only; excludes gauge and combo"}


def accuracy_score(a):
    if a <= 0.75:
        return 0.0
    if a <= 0.8278:
        return 16730 * (a - 0.75) ** 3.805
    if a <= 0.9793:
        return 56.4468 * a - 45.7187
    def high(x):
        return 0.2246 * 2.718 ** (120 * (x - 0.972)) + 9.02
    lower = high(0.9793)
    return lower + (high(a) - lower) / (high(1) - lower) * (15.5 - lower)


def single_rating(m, n):
    p = 150 - math.sqrt(max(150 ** 2 - (m - n) ** 2 / 2, 0))
    term = 25 - (m - 15.5) ** 2 / 25 - (n - 23) ** 2 / 69
    q = max(0 if term < 0 else math.sqrt(term) - 4, 0.5)
    if abs(p) < 1e-9:
        return math.exp(q * math.log(max(m, 1e-9)) + (1 - q) * math.log(max(n, 1e-9)))
    return max(q * m ** p + (1 - q) * n ** p, 0) ** (1 / p)


def chart_performance(chart, accuracy, bad_ratio=0):
    if not 0.75 <= accuracy <= 1 or not 0 <= bad_ratio <= 1 - accuracy + 1e-12:
        raise ValueError("v2_accuracy_outside_supported_domain")
    constants, dims = chart["v2"]["constants"], chart["v2"]["dimensions"]
    low, main, high = (constants[k] for k in ("sub_constant_1", "main_constant", "sub_constant_2"))
    n = accuracy_score(accuracy)
    r90, r95ref = single_rating(low, accuracy_score(0.9)), single_rating(low, accuracy_score(0.95))
    r95 = single_rating(main, accuracy_score(0.95))
    r100ref, r100 = single_rating(main, accuracy_score(1)), single_rating(high, accuracy_score(1))
    initial = single_rating(low if accuracy <= 0.95 else main, n)
    rating = initial
    if 0.9 < accuracy <= 0.95:
        rating = r95 if abs(r95ref - r90) < 1e-9 else r90 + (r95 - r90) * (initial - r90) / (r95ref - r90)
    elif accuracy > 0.95:
        rating = r100 if abs(r100ref - r95) < 1e-9 else r95 + (r100 - r95) * (initial - r95) / (r100ref - r95)
    speed = single_rating(dims["handspeed"], n)
    factor = min(n / dims["handspeed"], 1) if dims["handspeed"] > 0 else 1
    burst = single_rating(dims["burst"], n) * factor
    if burst > speed:
        denominator = dims["burst"] - dims["handspeed"]
        blend = (1 if n > dims["handspeed"] else 0) if abs(denominator) < 1e-9 else min(max((n - dims["handspeed"]) / denominator, 0), 1)
        burst = speed + blend * (burst - speed)
    return {"rating": rating, "accuracy": accuracy, "badRatio": bad_ratio,
            "dimensions": {"stamina": single_rating(dims["stamina"], n), "handspeed": speed, "burst": burst,
                           "accuracy": min(rating, n) + math.log(abs(rating - n) + 1),
                           "rhythm": single_rating(dims["rhythm"], n) * factor,
                           "complex": single_rating(dims["complex"], n) * (5000 / 9 * max(0.03 - bad_ratio, 0) ** 2 + 0.5)}}


def allocate_ok(total, weights, capacities):
    """Bounded water filling; no song indices determine the error allocation."""
    if total < -1e-8 or total > math.fsum(capacities) + 1e-8:
        raise ValueError("accuracy_allocation_infeasible")
    remaining, active, amounts = max(0.0, total), set(range(len(weights))), [0.0] * len(weights)
    while active:
        mass = math.fsum(weights[i] for i in sorted(active))
        capped = [i for i in sorted(active) if remaining * weights[i] / mass > capacities[i]]
        if not capped:
            for i in sorted(active):
                amounts[i] = remaining * weights[i] / mass
            break
        for i in capped:
            amounts[i] = capacities[i]
            remaining -= capacities[i]
            active.remove(i)
    return amounts


def course_performance(charts, targets, precision):
    total = sum(c["notes"] for c in charts)
    result = {}
    for tier in ("pass", "gold"):
        target = targets[tier]
        a = target["minimumAccuracyRatio"]
        bad = min(target["maximumBadRatio"], 1 - a)
        if a < 0.75:
            raise ValueError("historical_accuracy_below_v2_domain")
        ok_total = max(0, 2 * (1 - a - bad) * total)
        weights = [c["notes"] * p["pressure"] for c, p in zip(charts, precision["songs"])]
        capacities = [max(0, (0.5 - 2 * bad) * c["notes"]) for c in charts]
        oks = allocate_ok(ok_total, weights, capacities)
        songs = []
        for index, (chart, ok) in enumerate(zip(charts, oks), 1):
            local_a = max(0.75, min(1, 1 - bad - ok / chart["notes"] / 2))
            songs.append({"songIndex": index, "chartId": chart.get("id"), "notes": chart["notes"],
                          **chart_performance(chart, local_a, bad)})
        result[tier] = {"rating": math.fsum(s["rating"] * s["notes"] for s in songs) / total,
                        "accuracy": math.fsum(s["accuracy"] * s["notes"] for s in songs) / total,
                        "dimensions": {k: math.fsum(s["dimensions"][k] * s["notes"] for s in songs) / total
                                       for k in songs[0]["dimensions"]}, "songs": songs}
    return result


def performance_vector(performance):
    return {"target_rating_pass": performance["pass"]["rating"],
            "target_rating_gold": performance["gold"]["rating"],
            **{f"ability_{k}": v for k, v in performance["pass"]["dimensions"].items()}}
