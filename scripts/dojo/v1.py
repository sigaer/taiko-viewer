"""Independent V1 level evidence; never average its raw scale with V2."""
from __future__ import annotations

from collections import Counter, defaultdict
import math
from pathlib import Path
from statistics import median

from build import load_json
from portraits import number

V1_POLICY = {
    "source": "rating_structured_with_ids.json",
    "ambiguousStarFallback": "excluded_unless_matching_reviewed_upstream_reference",
    "minimumHistoryYears": 2,
    "constantResolutionMargin": 0.1,
    "minimumFitRadius": 1.5,
    "weightCandidates": [0.25, 0.5, 0.75],
    "selection": "nested_leave_year_out; equal grade weights; tie favors lower V1 weight",
}
# The level fit compares the mean. Peak is guarded separately; low/peak values
# remain descriptive so a balanced trio need not imitate a historical spread.
V1_METRICS = {"mean": (1.0, 0.15)}
LEVELS = {3: "hard", 4: "oni", 5: "edit"}


def v1_catalog(path: Path, metadata: dict, reference: dict | None = None) -> tuple[dict, dict]:
    """Fractional/non-star scores cannot be the importer's star fallback.

    Unverified imported scores lack an independent upstream snapshot. Equal-star
    scores may be genuine constants, but cannot be distinguished from fallback
    in this legacy format; preserve and explicitly exclude them as evidence.
    """
    rows, counts, verified = {}, Counter(), {}
    if reference is not None:
        if reference.get("schemaVersion") != "dojo-v1-reference-v1":
            raise ValueError("unsupported_v1_reference")
        for item in reference["records"]:
            key = item["songId"],item["difficulty"]
            if key in verified:
                raise ValueError("duplicate_v1_reference")
            verified[key] = item
    for name, row in load_json(path).get("songs", {}).items():
        song_id, level = row.get("id"), row.get("level")
        if type(song_id) is not int or type(level) is not int or level not in LEVELS:
            counts["invalid_identity"] += 1
            continue
        key = song_id, LEVELS[level]
        if key in rows:
            raise ValueError("duplicate_v1_chart_identity")
        value, notes = number(row.get("score")), number(row.get("combo"))
        source = row.get("url")
        expected_source = f"https://fumen-database.com/song/{song_id}-{level}/"
        meta = metadata.get(song_id, {})
        combos = meta.get("max_combo", [])
        star = number(meta.get(f"level_{level}"))
        if value is None or value <= 0 or value > 20 or notes is None or notes <= 0 or not notes.is_integer():
            status = "invalid_constant_or_notes"
        elif source != expected_source:
            status = "source_identity_unconfirmed"
        elif len(combos) < level or number(combos[level-1]) != notes:
            status = "catalog_notes_mismatch"
        elif star is None:
            status = "catalog_star_missing"
        elif key in verified:
            evidence = verified[key]
            if (evidence["source"] != source or evidence["notes"] != notes
                    or evidence["star"] != star or abs(evidence["constant"]-value) > 1e-9):
                raise ValueError("v1_reference_conflict")
            status = "verified_upstream_constant"
        elif abs(value-star) < 1e-9:
            status = "star_fallback_unresolved"
        else:
            status = "imported_non_star_constant"
        rows[key] = {"constant": value, "notes": int(notes) if notes is not None and notes.is_integer() else None,
                     "usable": status in ("imported_non_star_constant","verified_upstream_constant"), "status": status,
                     "source": source, "sourceKey": name, "independentlyVerified": status == "verified_upstream_constant"}
        counts[status] += 1
    return rows, dict(sorted(counts.items()))


def join_v1(chart, catalog):
    item = catalog.get((chart["sourceId"], chart["difficulty"]))
    if item is None:
        return {"usable": False, "status": "v1_missing", "constant": None}
    if item["notes"] != chart["notes"]:
        return {**item, "usable": False, "status": "chart_notes_mismatch"}
    return dict(item)


def course_v1(charts):
    if len(charts) != 3 or any(not c.get("v1", {}).get("usable") for c in charts):
        return None
    values = [c["v1"]["constant"] for c in charts]
    return {"mean": sum(values)/3, "low": min(values), "peak": max(values)}


def distance(values, metrics):
    return math.sqrt(sum(s["weight"] * ((values[k]-s["center"])/s["scale"])**2
                         for k,s in metrics.items()) / sum(s["weight"] for s in metrics.values()))


def build_v1_model(rows):
    grouped, audit = defaultdict(list), []
    for row in rows:
        values = course_v1(row["charts"])
        audit.append({"profileId": row["profile"]["id"], "year": row["profile"]["year"],
                      "included": values is not None,
                      "chartStatuses": [c.get("v1", {}).get("status", "v1_missing") for c in row["charts"]]})
        if values is not None:
            grouped[row["profile"]["year"]].append(values)
    years = sorted(grouped)
    if len(years) < V1_POLICY["minimumHistoryYears"]:
        return {"status": "insufficient_v1_history", "years": years, "audit": audit}
    metrics = {}
    for k,(weight,floor) in V1_METRICS.items():
        annual = [sum(x[k] for x in grouped[y])/len(grouped[y]) for y in years]
        metrics[k] = {"center": median(annual), "scale": max(floor, (max(annual)-min(annual))/2),
                      "min": min(annual), "max": max(annual), "weight": weight}
    values = [x for rows_in_year in grouped.values() for x in rows_in_year]
    margin = V1_POLICY["constantResolutionMargin"]
    return {"status": "ready", "years": years, "metrics": metrics, "audit": audit,
            "fitRadius": max(V1_POLICY["minimumFitRadius"], max(distance(x,metrics) for x in values)),
            "singleUpper": max(x["peak"] for x in values)+margin,
            "meanRangeRole": "reference_only; admission uses normalized soft distance",
            "meanRange": [min(x["mean"] for x in values)-margin, max(x["mean"] for x in values)+margin],
            "semantics": "imported V1 level evidence; equal years; no observed-player pass calibration"}
