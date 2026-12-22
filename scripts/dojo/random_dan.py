"""Request-time random courses fitted to multi-year whole-grade distributions."""
from __future__ import annotations

from collections import Counter
import hashlib
import json
import math
import random
import secrets

from history import HISTORY_POLICY, METRICS, candidate_rejection, evaluate_course, generate_conditions, quality_rejection
from precision import PRECISION_POLICY, PRECISION_METRICS
from performance import PERFORMANCE_POLICY
from v1 import V1_POLICY

VERSION = "dojo-random-hybrid-v8"
POLICY = {**HISTORY_POLICY, "maxRequestAttempts": 4096, "maxCandidateCharts": 2048,
          "auditAttempts": 2000, "auditExamples": 5, "metrics": METRICS,
          "precision": PRECISION_POLICY, "precisionMetrics": PRECISION_METRICS, "performance": PERFORMANCE_POLICY,
          "v1": V1_POLICY}


def ordered_indices(flat, count):
    """Unrank three distinct chart indices without allocating permutations."""
    first, rest = divmod(flat, (count - 1) * (count - 2))
    second_rank, third = divmod(rest, count - 2)
    second = second_rank + (second_rank >= first)
    for removed in sorted((first, second)):
        if third >= removed:
            third += 1
    return first, second, third


def prepare_pool(model, pool):
    if len(pool) > POLICY["maxCandidateCharts"]:
        raise ValueError("candidate_chart_limit")
    pool = sorted(pool, key=lambda c: c["id"])
    if len({c["id"] for c in pool}) != len(pool):
        raise ValueError("duplicate_candidate_chart")
    if any(quality_rejection(c) or candidate_rejection(c, model) for c in pool):
        raise ValueError("ineligible_candidate_chart")
    return pool


def permutation_stream(model, pool, seed, limit):
    total = len(pool) * (len(pool) - 1) * (len(pool) - 2) if len(pool) >= 3 else 0
    entropy = hashlib.sha256(json.dumps([VERSION, model["id"], seed], ensure_ascii=False).encode()).digest()
    rng = random.Random(int.from_bytes(entropy, "big"))
    for flat in rng.sample(range(total), min(total, limit)):
        yield [pool[i] for i in ordered_indices(flat, len(pool))]


def assess(chosen, model):
    if len({c["sourceId"] for c in chosen}) != 3:
        return "same_song_different_difficulty", None
    conditions = generate_conditions(chosen, model)
    reason, fit, aggregate = evaluate_course(chosen, model, conditions)
    if reason:
        return reason, None
    return None, {"chartIds": [c["id"] for c in chosen], "aggregate": aggregate,
                  "fit": fit, "conditions": conditions}


def draw_course(model, pool, seed=None, max_attempts=None):
    pool = prepare_pool(model, pool)
    seed = secrets.token_hex(16) if seed is None else seed
    if not isinstance(seed, str) or not 1 <= len(seed) <= 128:
        raise ValueError("invalid_request_seed")
    limit = POLICY["maxRequestAttempts"] if max_attempts is None else max_attempts
    if type(limit) is not int or not 1 <= limit <= POLICY["maxRequestAttempts"]:
        raise ValueError("invalid_request_attempt_limit")
    total = math.prod((len(pool), len(pool) - 1, len(pool) - 2)) if len(pool) >= 3 else 0
    result = {"modelVersion": VERSION, "templateId": model["id"], "seed": seed,
              "selectionMode": "request_time_whole_grade_sampling", "historyYears": model["portraitYears"],
              "conditionYears": model["conditionYears"], "searchSpace": total,
              "maxAttempts": limit, "attempts": 0, "rejectionCounts": {}, "course": None}
    rejections = Counter()
    for chosen in permutation_stream(model, pool, seed, limit):
        result["attempts"] += 1
        reason, course = assess(chosen, model)
        if reason:
            rejections[reason] += 1
            continue
        result["course"] = course
        break
    result["status"] = "sampled" if result["course"] else "no_feasible_combination" if result["attempts"] == total else "search_budget_exhausted"
    result["rejectionCounts"] = dict(sorted(rejections.items()))
    return result


def draw_from_catalog(catalog, template_id, seed=None, max_attempts=None):
    if catalog.get("schemaVersion") != "dojo-random-runtime-v2" or catalog.get("modelVersion") != VERSION:
        raise ValueError("unsupported_runtime_catalog")
    entry = catalog["gradeModels"].get(template_id)
    if entry is None:
        raise ValueError("unknown_grade_model")
    charts = {c["id"]: c for c in catalog["charts"]}
    if len(charts) != len(catalog["charts"]):
        raise ValueError("duplicate_runtime_chart_identity")
    pool = [charts[k] for k in entry["candidateChartIds"]]
    result = draw_course(entry["model"], pool, seed, max_attempts)
    result.update({"buildIdentity": catalog["buildIdentity"], "availabilityAsOf": catalog["availabilityAsOf"]})
    return result


def audit_grade(model, pool, seed):
    """Bounded diagnostic sampling, never an offline combination inventory."""
    pool = prepare_pool(model, pool)
    counts, examples, songs = Counter(), [], set()
    precision_ranges = {tier: {"minimumGoodRatio": None, "maximumGoodRatio": None,
                               "minimumAccuracyRatio": None, "maximumAccuracyRatio": None,
                               "minimumChangePercentagePoints": None, "maximumChangePercentagePoints": None,
                               "relaxed": 0, "tightened": 0, "unchanged": 0} for tier in ("pass", "gold")}
    attempted = accepted = 0
    for chosen in permutation_stream(model, pool, seed, POLICY["auditAttempts"]):
        attempted += 1
        reason, course = assess(chosen, model)
        if reason:
            counts[reason] += 1
            continue
        accepted += 1
        for tier, stats in precision_ranges.items():
            adjustment = course["conditions"]["precisionAdjustment"][tier]
            ratio, change = adjustment["adjustedGoodRatio"], adjustment["changePercentagePoints"]
            for key, value, select in (("minimumGoodRatio", ratio, min), ("maximumGoodRatio", ratio, max),
                                       ("minimumAccuracyRatio", adjustment["minimumAccuracyRatio"], min),
                                       ("maximumAccuracyRatio", adjustment["minimumAccuracyRatio"], max),
                                       ("minimumChangePercentagePoints", change, min),
                                       ("maximumChangePercentagePoints", change, max)):
                stats[key] = value if stats[key] is None else select(stats[key], value)
            stats["relaxed" if change < -1e-9 else "tightened" if change > 1e-9 else "unchanged"] += 1
        songs.update(c["sourceId"] for c in chosen)
        if len(examples) < POLICY["auditExamples"]:
            examples.append(course)
    return {"templateId": model["id"], "grade": model["grade"], "candidateCharts": len(pool),
            "candidateSongs": len({c["sourceId"] for c in pool}),
            "orderedSearchSpace": len(pool) * (len(pool) - 1) * (len(pool) - 2) if len(pool) >= 3 else 0,
            "examined": attempted, "acceptedInSample": accepted,
            "sampleAcceptanceRatio": round(accepted / attempted, 6) if attempted else None,
            "acceptedSampleSongCoverage": len(songs), "rejectionCounts": dict(sorted(counts.items())),
            "precisionConditionRanges": precision_ranges,
            "samples": examples,
            "semantics": "acceptedInSample counts diagnostic trials, not all feasible library combinations"}
