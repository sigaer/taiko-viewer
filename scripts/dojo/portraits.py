"""V2 chart/course portraits. All aggregates are descriptive, not pass predictors."""
from __future__ import annotations

import math

PORTRAIT_VERSION = "dojo-portraits-v2-v1"
DIMENSIONS = ("stamina", "handspeed", "burst", "complex", "rhythm")
CONSTANTS = ("sub_constant_1", "main_constant", "sub_constant_2")
COURSES = ("easy", "normal", "hard", "oni", "edit")


def number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        return None
    try:
        parsed = float(value)
        return parsed if math.isfinite(parsed) and parsed >= 0 else None
    except ValueError:
        return None


def rounded(value):
    return round(value, 6)


def constants_row(row: dict) -> dict:
    result = {key: number(row.get(key)) for key in (*DIMENSIONS, *CONSTANTS)}
    notes = number(row.get("totalNotes"))
    if any(v is None for v in result.values()) or notes is None or notes <= 0 or not notes.is_integer():
        raise ValueError("invalid_v2_constants")
    return {"notes": int(notes), "dimensions": {k: result[k] for k in DIMENSIONS},
            "constants": {k: result[k] for k in CONSTANTS}}


def catalog_long_notes(song: dict, difficulty: str, notes: int) -> dict:
    index = COURSES.index(difficulty)
    def at(key):
        values = song.get(key)
        return values[index] if isinstance(values, list) and len(values) > index else None
    count = number(at("max_combo"))
    if count != notes:
        return {"status": "unavailable", "reason": "catalog_note_count_mismatch"}
    durations, balloons = at("roll_times"), at("balloons")
    seconds, hits = number(at("roll_time")), number(at("balloon_num"))
    if (not isinstance(durations, list) or any(number(n) is None for n in durations)
            or seconds is None or abs(sum(float(n) for n in durations) - seconds) > 0.001
            or not isinstance(balloons, list) or any(type(n) is not int or n <= 0 for n in balloons)
            or hits is None or sum(balloons) != hits):
        return {"status": "unavailable", "reason": "catalog_long_note_fields_missing_or_inconsistent"}
    return {"status": "catalog_consistent", "source": "song_data.json",
            "yellowRollSeconds": seconds, "yellowRollDurations": durations,
            "balloonHits": int(hits), "balloonCounts": balloons}


def chart_portrait(song: dict, metadata: dict | None, v2: dict | None, timing: dict | None) -> dict:
    result = {"sourceId": song["sourceId"], "difficulty": song["difficulty"], "notes": song["notes"],
              "v2": None, "timing": {"status": "unavailable", "reason": "tja_missing"},
              "longNotes": {"status": "unavailable", "reason": "catalog_missing"}, "issues": []}
    if v2 and v2["notes"] == song["notes"]:
        result["v2"] = v2
    else:
        result["issues"].append("v2_missing" if not v2 else "v2_note_count_mismatch")
    if metadata and song["difficulty"] in COURSES:
        result["longNotes"] = catalog_long_notes(metadata, song["difficulty"], song["notes"])
    if timing:
        if timing.get("status") == "ready" and timing.get("notes") != song["notes"]:
            result["timing"] = {"status": "unavailable", "reason": "tja_note_count_mismatch",
                                "observedNotes": timing.get("notes")}
        else:
            result["timing"] = timing
    if result["timing"]["status"] != "ready":
        result["issues"].append(result["timing"]["reason"])
    # Catalog roll times may use an effective hitting window, shorter than the
    # literal TJA 5/6-to-8 span. Keep both; do not replace one with the other.
    t = result["timing"]
    if t["status"] == "ready" and not t.get("longNoteStructureValid", True):
        result["issues"].append("tja_long_note_structure_unresolved")
    if t["status"] == "ready" and t.get("balloonHits") is not None and t.get("yellowRollSeconds") is not None:
        if result["longNotes"]["status"] != "unavailable":
            result["longNotes"]["tjaYellowSpanSeconds"] = t["yellowRollSeconds"]
            if result["longNotes"]["balloonHits"] != t["balloonHits"]:
                result["issues"].append("balloon_count_conflict")
                result["longNotes"] = {"status": "unavailable", "reason": "balloon_count_conflict"}
        else:
            result["longNotes"] = {"status": "tja_span_only", "source": "selected_tja_branch",
                                   "yellowRollSeconds": t["yellowRollSeconds"],
                                   "balloonHits": t["balloonHits"], "balloonCounts": t["balloonCounts"]}
    return result


def timing_summary(charts: list[dict]) -> dict:
    if len(charts) != 3 or any(c["timing"]["status"] != "ready" for c in charts):
        return {"status": "incomplete", "durationSeconds": None}
    return {"status": "ready", "durationSeconds": rounded(sum(c["timing"]["chartDurationSeconds"] for c in charts)),
            "perSongDurationSeconds": [c["timing"]["chartDurationSeconds"] for c in charts]}


def aggregate_course(charts: list[dict]) -> dict | None:
    if len(charts) != 3 or any(not c["v2"] for c in charts):
        return None
    notes = [c["notes"] for c in charts]
    total = sum(notes)
    dimensions, constants = {}, {}
    for group, keys, target in (("dimensions", DIMENSIONS, dimensions), ("constants", CONSTANTS, constants)):
        for key in keys:
            values = [c["v2"][group][key] for c in charts]
            maximum = max(values)
            target[key] = {"mean": rounded(sum(values) / 3),
                           "noteWeightedMean": rounded(sum(v * n for v, n in zip(values, notes)) / total),
                           "min": min(values), "max": maximum,
                           "peakSongIndices": [i + 1 for i, v in enumerate(values) if v == maximum],
                           "thirdMinusFirst": rounded(values[2] - values[0])}
    def highest(values):
        threshold = sorted(values.values(), reverse=True)[1]
        return sorted((k for k in DIMENSIONS if values[k] >= threshold), key=lambda k: (-values[k], k))
    order = [{"songIndex": i + 1, "sourceId": c["sourceId"], "notes": c["notes"],
              "dimensions": c["v2"]["dimensions"], "constants": c["v2"]["constants"],
              "highestDimensions": highest(c["v2"]["dimensions"])}
             for i, c in enumerate(charts)]
    load = {"status": "timing_incomplete", "durationSeconds": None,
            "staminaConstantMinutes": None, "fatiguePrediction": None}
    if all(c["timing"]["status"] == "ready" for c in charts):
        durations = [c["timing"]["chartDurationSeconds"] for c in charts]
        duration = sum(durations)
        exposure = [c["v2"]["dimensions"]["stamina"] * seconds / 60 for c, seconds in zip(charts, durations)]
        pairs = [sum(exposure[:2]), sum(exposure[1:])]
        load = {"status": "descriptive_proxy", "durationSeconds": rounded(duration),
                "timeWeightedDimensions": {k: rounded(sum(c["v2"]["dimensions"][k] * d for c, d in zip(charts, durations)) / duration) for k in DIMENSIONS},
                "staminaConstantMinutes": rounded(sum(exposure)),
                "prefixStaminaConstantMinutes": [rounded(sum(exposure[:i])) for i in (1, 2, 3)],
                "largestAdjacentExposure": {"value": rounded(max(pairs)),
                    "songIndices": [[1, 2], [2, 3]][pairs.index(max(pairs))]},
                "peakDensity": {window: {"notesPerSecond": max(c["timing"]["peakDensity"][window]["notesPerSecond"] for c in charts),
                    "songIndices": [i + 1 for i, c in enumerate(charts) if c["timing"]["peakDensity"][window]["notesPerSecond"] == max(x["timing"]["peakDensity"][window]["notesPerSecond"] for x in charts)]}
                    for window in ("1s", "5s", "15s")},
                "interSongRestSeconds": None, "fatiguePrediction": None}
    return {"notesTotal": total, "dimensions": dimensions, "constants": constants, "songOrder": order,
            "load": load, "overallDifficultyScore": None}


def rate_requirement(required: int, charts: list[dict]) -> dict:
    if any(c["longNotes"]["status"] == "unavailable" for c in charts):
        return {"status": "long_note_data_missing", "minimumCount": required,
                "allBalloonsClearedHitsPerSecond": None}
    seconds = sum(c["longNotes"]["yellowRollSeconds"] for c in charts)
    balloons = sum(c["longNotes"]["balloonHits"] for c in charts)
    yellow = max(0, required - balloons)
    effective = all(c["longNotes"]["status"] == "catalog_consistent" for c in charts)
    return {"status": "conditional" if seconds > 0 or yellow == 0 else "unreachable_with_recorded_long_notes",
            "minimumCount": required, "balloonHitsIfAllCleared": balloons,
            "minimumYellowHitsIfAllBalloonsCleared": yellow,
            "yellowRollSeconds": rounded(seconds),
            "windowBasis": "catalog_effective_window" if effective else "includes_literal_tja_spans",
            "allBalloonsClearedHitsPerSecond": rounded(yellow / seconds) if seconds > 0 else 0 if yellow == 0 else None,
            "noBalloonCreditHitsPerSecond": rounded(required / seconds) if seconds > 0 else 0 if required == 0 else None}


def condition_pressure(tier: dict, charts: list[dict]) -> dict:
    if tier["status"] == "invalid":
        return {"status": "invalid_conditions", "judgment": None, "drumroll": [], "hits": []}
    features = tier["features"]
    judgment = features["judgment"]
    rolls, hits = [], []
    for rule in tier["rules"]:
        if rule["metric"] not in ("drumroll", "hits"):
            continue
        selected = [charts[rule["songIndex"] - 1]] if rule["scope"] == "song" else charts
        entry = {"scope": rule["scope"], "songIndex": rule["songIndex"], "threshold": rule["threshold"]}
        if rule["metric"] == "drumroll":
            rolls.append({**entry, **rate_requirement(rule["threshold"], selected)})
        else:
            # Good and OK both count as judged hits. These rates are conditional
            # on the chosen miss allocation, not a substitute for the hit exam.
            extra = max(0, rule["threshold"] - sum(c["notes"] for c in selected))
            j = judgment.get("perSong", [])[rule["songIndex"] - 1] if rule["scope"] == "song" and judgment.get("perSong") else judgment
            miss = j.get("maxBad")
            hits.append({**entry, "allJudgedNotesHit": rate_requirement(extra, selected),
                         "maximumAllowedMisses": None if miss is None else rate_requirement(
                             max(0, rule["threshold"] - sum(c["notes"] for c in selected) + miss), selected)})
    return {"status": tier["status"], "judgment": judgment,
            "precisionFloorInformative": (judgment.get("minimumGood") or 0) > 0,
            "gaugePercent": features["gaugePercent"], "gaugeDynamicsModeled": False,
            "drumroll": rolls, "hits": hits, "overallConditionScore": None}
