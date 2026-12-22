from __future__ import annotations

from copy import deepcopy
import unittest

from conditions import normalize_conditions
from portraits import aggregate_course, chart_portrait, condition_pressure, constants_row, rate_requirement, timing_summary


def chart(value=10, seconds=60, notes=100):
    return {"sourceId": 1, "notes": notes, "longNotes": {"status": "catalog_consistent", "yellowRollSeconds": 2,
            "balloonHits": 4}, "v2": {"dimensions": dict.fromkeys(("stamina", "handspeed", "burst", "complex", "rhythm"), value),
            "constants": dict.fromkeys(("sub_constant_1", "main_constant", "sub_constant_2"), value)},
            "timing": {"status": "ready", "chartDurationSeconds": seconds,
            "peakDensity": {w: {"notesPerSecond": value} for w in ("1s", "5s", "15s")}}}


class PortraitTests(unittest.TestCase):
    def test_weighted_means_and_peak_do_not_hide_one_hard_song(self):
        charts = [chart(5, 60, 100), chart(5, 60, 100), chart(14, 120, 800)]
        before = deepcopy(charts)
        result = aggregate_course(charts)
        self.assertEqual(result["constants"]["main_constant"]["mean"], 8)
        self.assertEqual(result["constants"]["main_constant"]["max"], 14)
        self.assertEqual(result["constants"]["main_constant"]["noteWeightedMean"], 12.2)
        self.assertEqual(result["load"]["timeWeightedDimensions"]["stamina"], 9.5)
        self.assertEqual(result["load"]["staminaConstantMinutes"], 38)
        self.assertEqual(result["load"]["largestAdjacentExposure"]["songIndices"], [2, 3])
        self.assertIsNone(result["overallDifficultyScore"])
        self.assertTrue(charts == before, "aggregation must preserve input ownership")

    def test_order_changes_exposure_prefix_not_course_mean(self):
        forward = aggregate_course([chart(5), chart(8), chart(14)])
        reverse = aggregate_course([chart(14), chart(8), chart(5)])
        self.assertEqual(forward["constants"]["main_constant"]["mean"], reverse["constants"]["main_constant"]["mean"])
        self.assertNotEqual(forward["load"]["prefixStaminaConstantMinutes"], reverse["load"]["prefixStaminaConstantMinutes"])

    def test_tied_dimensions_preserved_instead_of_arbitrary_two(self):
        result = aggregate_course([chart(), chart(), chart()])
        self.assertEqual(len(result["songOrder"][0]["highestDimensions"]), 5)

    def test_missing_chart_never_averages_only_remaining_two(self):
        missing = chart(); missing["v2"] = None
        self.assertIsNone(aggregate_course([chart(), chart(), missing]))
        missing = chart(); missing["timing"] = {"status": "unavailable"}
        result = aggregate_course([chart(), chart(), missing])
        self.assertEqual(result["load"]["status"], "timing_incomplete")
        self.assertIsNone(result["load"]["durationSeconds"])

    def test_timing_stays_available_when_v2_is_missing(self):
        rows = [chart(), chart(), chart()]
        rows[0]["v2"] = None
        self.assertIsNone(aggregate_course(rows))
        self.assertEqual(timing_summary(rows)["durationSeconds"], 180)

    def test_rate_is_conditional_on_balloon_clearance(self):
        result = rate_requirement(14, [chart()])
        self.assertEqual(result["allBalloonsClearedHitsPerSecond"], 5)
        self.assertEqual(result["noBalloonCreditHitsPerSecond"], 7)
        c = chart(); c["longNotes"]["yellowRollSeconds"] = 0
        self.assertEqual(rate_requirement(4, [c])["allBalloonsClearedHitsPerSecond"], 0)
        self.assertEqual(rate_requirement(5, [c])["status"], "unreachable_with_recorded_long_notes")

    def test_hit_exam_accounts_for_judged_hits_and_miss_headroom(self):
        data = normalize_conditions({"hitCountAtLeast": 305, "badCountLessThan": 5}, [100, 100, 100])
        pressure = condition_pressure(data, [chart(), chart(), chart()])
        self.assertEqual(pressure["hits"][0]["allJudgedNotesHit"]["minimumCount"], 5)
        self.assertEqual(pressure["hits"][0]["maximumAllowedMisses"]["minimumCount"], 9)
        data = normalize_conditions({"hitCountAtLeast": 290, "badCountLessThan": 5}, [100, 100, 100])
        pressure = condition_pressure(data, [chart(), chart(), chart()])
        self.assertEqual(pressure["hits"][0]["maximumAllowedMisses"]["minimumCount"], 0)

    def test_constant_values_are_validated_without_nan_or_boolean_coercion(self):
        row = {**dict.fromkeys(("stamina", "handspeed", "burst", "complex", "rhythm", "sub_constant_1", "main_constant", "sub_constant_2"), "0"), "totalNotes": "100"}
        self.assertEqual(constants_row(row)["notes"], 100)
        for value in ("NaN", "Infinity", True, -1):
            with self.subTest(value=value), self.assertRaises(ValueError):
                constants_row({**row, "main_constant": value})

    def test_catalog_and_tja_note_mismatch_cannot_publish_timing(self):
        source = {"sourceId": 1, "difficulty": "oni", "notes": 100}
        timing = {"status": "ready", "notes": 99}
        result = chart_portrait(source, None, None, timing)
        self.assertEqual(result["timing"]["reason"], "tja_note_count_mismatch")
        self.assertIsNone(result["v2"])

    def test_catalog_effective_window_and_literal_span_stay_separate(self):
        source = {"sourceId": 1, "difficulty": "oni", "notes": 100}
        meta = {"max_combo": [0, 0, 0, 100, 0], "roll_times": [None, None, None, [1.9], None],
                "roll_time": [None, None, None, 1.9, None], "balloons": [None, None, None, [4], None],
                "balloon_num": [None, None, None, 4, None]}
        t = {"status": "ready", "notes": 100, "yellowRollSeconds": 2, "balloonHits": 4}
        result = chart_portrait(source, meta, None, t)
        self.assertEqual(result["longNotes"]["yellowRollSeconds"], 1.9)
        self.assertEqual(result["longNotes"]["tjaYellowSpanSeconds"], 2)
        self.assertEqual(result["longNotes"]["status"], "catalog_consistent")


if __name__ == "__main__":
    unittest.main()
