"""Offline, versioned condition model. No DB, network or Viewer runtime imports."""
from __future__ import annotations

from collections import deque
from typing import Any

MODEL_VERSION = "dojo-conditions-v1"
FIELDS = {
    "soulGaugePercent": ("gauge", ">="),
    "goodCountAtLeast": ("good", ">="),
    "okCountLessThan": ("ok", "<"),
    "badCountLessThan": ("bad", "<"),
    "drumrollCountAtLeast": ("drumroll", ">="),
    "hitCountAtLeast": ("hits", ">="),
}
JUDGMENTS = {"good", "ok", "bad"}


def issue(code: str, severity: str = "warning", **details: Any) -> dict:
    return {"code": code, "severity": severity, **details}


def integer(value: Any) -> bool:
    return type(value) is int


def normalize_conditions(raw: Any, notes: list[int], evidence: dict | None = None) -> dict:
    """Keep raw values. Scalars are provisional unless a table proves their scope.

    Evidence maps source fields to {scope, values, texts}. values are canonical
    legacy thresholds (< for ok/bad, >= otherwise), NOT inclusive bounds.
    """
    problems: list[dict] = []
    rules: list[dict] = []
    if len(notes) != 3 or any(not integer(n) or n <= 0 for n in notes):
        return {"raw": raw, "rules": [], "features": None,
                "status": "invalid", "issues": [issue("invalid_song_note_counts", "error")]}
    if not isinstance(raw, dict) or not raw:
        return {"raw": raw, "rules": [], "features": None,
                "status": "invalid", "issues": [issue("missing_conditions", "error")]}
    problems.extend((evidence or {}).get("_issues", []))
    for field, value in raw.items():
        if field not in FIELDS:
            problems.append(issue("unknown_condition_field", "error", field=field))
            continue
        metric, operator = FIELDS[field]
        values = value if isinstance(value, list) else [value]
        if (not values or any(not integer(v) or v < 0 for v in values)
                or isinstance(value, list) and (len(values) != 3 or metric == "gauge")):
            problems.append(issue("invalid_condition_value", "error", field=field))
            continue
        if metric == "gauge" and values[0] > 100:
            problems.append(issue("invalid_gauge_percent", "error", field=field))
            continue
        scope = "song" if isinstance(value, list) else "course_total"
        if metric == "gauge":
            scope = "course_gauge"
        basis = "legacy_vector" if isinstance(value, list) else "legacy_scalar_convention"
        verified = False
        proof = (evidence or {}).get(field)
        if proof:
            expected = proof["values"]
            compatible_values = values == expected or (
                len(values) == 1 and len(expected) == 3 and all(v == values[0] for v in expected))
            if compatible_values:
                scope = proof["scope"]
                values = expected
                basis = "snapshot_table"
                verified = True
            else:
                problems.append(issue("snapshot_value_conflict", field=field,
                                      structured=value, snapshot=expected))
        if not verified:
            problems.append(issue("scope_unverified", field=field))
        for index, threshold in enumerate(values):
            bound = threshold - 1 if operator == "<" else threshold
            rule = {"sourceField": field, "metric": metric, "operator": operator,
                    "threshold": threshold, "inclusiveBound": bound, "scope": scope,
                    "songIndex": index + 1 if scope == "song" else None,
                    "scopeBasis": basis, "snapshotVerified": verified}
            rules.append(rule)
            if bound < 0:
                problems.append(issue("impossible_count_limit", "error", field=field))
            if metric == "good":
                capacity = notes[index] if scope == "song" else sum(notes)
                if bound > capacity:
                    problems.append(issue("good_exceeds_notes", "error", field=field))
    for field in (evidence or {}):
        if field != "_issues" and field not in raw:
            problems.append(issue("snapshot_metric_missing_from_structured", field=field))
    invalid = any(p["severity"] == "error" for p in problems)
    status = "invalid" if invalid else "review_required" if problems else "snapshot_consistent"
    return {"raw": raw, "rules": rules,
            "features": None if invalid else condition_features(rules, notes),
            "status": status, "issues": problems}


def max_flow(capacity: list[list[int]], source: int, sink: int) -> int:
    """Seven-node integer flow; no dependency or iteration over note counts."""
    residual = [row[:] for row in capacity]
    total = 0
    while True:
        parent = [-1] * len(residual)
        parent[source] = source
        queue = deque([source])
        while queue and parent[sink] == -1:
            start = queue.popleft()
            for end, free in enumerate(residual[start]):
                if free > 0 and parent[end] == -1:
                    parent[end] = start
                    queue.append(end)
        if parent[sink] == -1:
            return total
        amount = sum(capacity[source])
        end = sink
        while end != source:
            start = parent[end]
            amount = min(amount, residual[start][end])
            end = start
        end = sink
        while end != source:
            start = parent[end]
            residual[start][end] -= amount
            residual[end][start] += amount
            end = start
        total += amount


def judgment_features(rules: list[dict], notes: list[int]) -> dict:
    """Exact marginal budgets for judgment constraints, excluding gauge/long notes.

    good_i + ok_i + bad_i = notes_i. Global and per-song constraints must
    hold together. Marginal ok/bad maxima need not be jointly attainable.
    """
    total = sum(notes)
    caps = {"ok": notes[:], "bad": notes[:]}
    global_caps = {"ok": total, "bad": total}
    local_good = [0, 0, 0]
    global_good = 0
    present = {r["metric"] for r in rules} & JUDGMENTS
    if not present:
        return {"status": "no_judgment_constraints", "minimumGood": None,
                "minimumGoodRatio": None}
    for rule in rules:
        metric, bound = rule["metric"], rule["inclusiveBound"]
        if metric not in JUDGMENTS:
            continue
        if rule["scope"] == "song":
            slot = rule["songIndex"] - 1
            if metric == "good":
                local_good[slot] = max(local_good[slot], bound)
            else:
                caps[metric][slot] = min(caps[metric][slot], bound)
        elif metric == "good":
            global_good = max(global_good, bound)
        else:
            global_caps[metric] = min(global_caps[metric], bound)
    space = [n - g for n, g in zip(notes, local_good)]
    capacity = [[0] * 7 for _ in range(7)]
    for node, metric in ((1, "ok"), (2, "bad")):
        capacity[0][node] = global_caps[metric]
        for i in range(3):
            capacity[node][i + 3] = caps[metric][i]
    for i in range(3):
        capacity[i + 3][6] = space[i]
    max_errors = min(max_flow(capacity, 0, 6), total - global_good)
    maxima = {metric: min(global_caps[metric], sum(min(caps[metric][i], space[i])
               for i in range(3)), total - global_good) for metric in ("ok", "bad")}
    per_song = []
    for i, n in enumerate(notes):
        local_max = {metric: min(caps[metric][i], global_caps[metric], space[i],
                                total - global_good) for metric in ("ok", "bad")}
        errors = min(space[i], sum(local_max.values()), total - global_good)
        per_song.append({"songIndex": i + 1, "notes": n, "maxOk": local_max["ok"],
                         "maxBad": local_max["bad"], "minimumGood": n - errors,
                         "minimumGoodRatio": round((n - errors) / n, 8)})
    return {"status": "judgment_constraints_only", "minimumGood": total - max_errors,
            "minimumGoodRatio": round((total - max_errors) / total, 8),
            "maxOk": maxima["ok"], "maxBad": maxima["bad"],
            "maxNonGood": max_errors,
            "okBudgetPer1000Notes": round(maxima["ok"] / total * 1000, 6),
            "badBudgetPer1000Notes": round(maxima["bad"] / total * 1000, 6),
            "explicitMetrics": sorted(present), "perSong": per_song}


def condition_features(rules: list[dict], notes: list[int]) -> dict:
    roll = [r for r in rules if r["metric"] == "drumroll"]
    return {
        "notesTotal": sum(notes),
        "judgment": judgment_features(rules, notes),
        "gaugePercent": next((r["threshold"] for r in rules if r["metric"] == "gauge"), None),
        "drumroll": {"status": "duration_and_balloon_data_required" if roll else "not_specified",
                     "minimumCount": sum(r["threshold"] for r in roll) if roll else None,
                     "scope": roll[0]["scope"] if roll else None,
                     "requiredHitsPerSecond": None},
        "hits": {"rules": [{"scope": r["scope"], "songIndex": r["songIndex"],
                             "minimumCount": r["threshold"]} for r in rules if r["metric"] == "hits"],
                 "judgmentRatioEquivalent": None},
        "signature": "|".join(sorted(f'{r["metric"]}:{r["scope"]}' for r in rules
                                      if r["songIndex"] in (None, 1))),
    }


def compare_gold(red: dict, gold: dict) -> dict:
    """Check gold implies each red constraint, without inventing missing metrics."""
    problems = []
    if red["status"] == "invalid" or gold["status"] == "invalid":
        return {"status": "not_comparable", "issues": [issue("invalid_tier")]}
    for r in red["rules"]:
        metric = r["metric"]
        related = [g for g in gold["rules"] if g["metric"] == metric]
        details = {"metric": metric, "scope": r["scope"], "songIndex": r["songIndex"]}
        if not related:
            problems.append(issue("gold_metric_missing", **details))
            continue
        if metric in JUDGMENTS:
            feature = gold["features"]["judgment"]
            if r["scope"] == "song":
                feature = feature["perSong"][r["songIndex"] - 1]
            field = {"good": "minimumGood", "ok": "maxOk", "bad": "maxBad"}[metric]
            guaranteed = feature[field]
        elif r["scope"] == "song":
            guaranteed = max((g["inclusiveBound"] for g in related
                              if g["scope"] == "song" and g["songIndex"] == r["songIndex"]), default=0)
        else:
            guaranteed = max(sum(g["inclusiveBound"] for g in related if g["scope"] == "song"),
                             max((g["inclusiveBound"] for g in related if g["scope"] != "song"), default=0))
        if (guaranteed > r["inclusiveBound"] if r["operator"] == "<" else guaranteed < r["inclusiveBound"]):
            problems.append(issue("gold_weaker_than_red", "error", **details))
    return {"status": "conflict" if any(p["severity"] == "error" for p in problems)
            else "not_comparable" if problems else "consistent_under_modeled_scopes", "issues": problems}
