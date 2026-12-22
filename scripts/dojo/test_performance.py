from copy import deepcopy
import unittest

from conditions import normalize_conditions
from performance import (accuracy_score, allocate_ok, chart_performance, course_performance,
                         scalar_boundary, single_rating)
from precision import course_precision
from history import build_grade_model, candidate_rejection, evaluate_course, generate_conditions
from test_random_dan import candidate, historical


class TargetPerformanceTests(unittest.TestCase):
    def test_pure_good_and_comprehensive_accuracy_are_distinct(self):
        boundary = scalar_boundary(normalize_conditions(
            {"goodCountAtLeast": 878, "badCountLessThan": 27}, [291, 536, 387]))
        self.assertAlmostEqual(boundary["minimumAccuracyRatio"], 1033 / 1214)
        self.assertEqual((boundary["good"], boundary["ok"], boundary["bad"]), (878, 310, 26))

    def test_historical_initial_dan_red_is_below_85_but_gold_can_exceed_it(self):
        # Nijiiro 2024: 1,265 notes, red good>=866/bad<28; gold>=917/bad<14.
        red = scalar_boundary(normalize_conditions({"goodCountAtLeast": 866, "badCountLessThan": 28}, [390, 489, 386]))
        gold = scalar_boundary(normalize_conditions({"goodCountAtLeast": 917, "badCountLessThan": 14}, [390, 489, 386]))
        self.assertAlmostEqual(red["minimumAccuracyRatio"], 2104 / 2530)
        self.assertLess(red["minimumAccuracyRatio"], 0.85)
        self.assertGreater(gold["minimumAccuracyRatio"], 0.85)

    def test_no_explicit_precision_exam_is_not_an_accuracy_target(self):
        self.assertIsNone(scalar_boundary(normalize_conditions({"badCountLessThan": 30}, [434, 488, 558])))
        with self.assertRaisesRegex(ValueError, "course_judgments"):
            scalar_boundary(normalize_conditions({"goodCountAtLeast": [50, 50, 50]}, [100]*3))

    def test_ok_and_bad_caps_use_the_same_joint_boundary(self):
        boundary = scalar_boundary(normalize_conditions({"okCountLessThan": 194, "badCountLessThan": 11}, [700,700,808]))
        self.assertEqual((boundary["good"], boundary["ok"], boundary["bad"]), (2005,193,10))
        self.assertAlmostEqual(boundary["minimumAccuracyRatio"], 2101.5 / 2208)

    def test_v2_uses_low_constant_below_90_and_main_at_95(self):
        chart = candidate(4)
        changed = deepcopy(chart)
        changed["v2"]["constants"]["main_constant"] = 12
        changed["v2"]["constants"]["sub_constant_2"] = 14
        self.assertEqual(chart_performance(chart, .85)["rating"], chart_performance(changed, .85)["rating"])
        self.assertGreater(chart_performance(changed, .95)["rating"], chart_performance(chart, .95)["rating"])
        self.assertAlmostEqual(chart_performance(changed, .95)["rating"], single_rating(12, accuracy_score(.95)))
        self.assertAlmostEqual(chart_performance(changed, 1)["rating"], single_rating(14, accuracy_score(1)))

    def test_unmodeled_sub75_accuracy_is_never_reported_as_zero_difficulty(self):
        with self.assertRaisesRegex(ValueError, "supported_domain"):
            chart_performance(candidate(4), .7)

    def test_error_allocation_preserves_course_accuracy_and_precision_roles(self):
        model = build_grade_model("八段", [historical(2020, (8,8,8)), historical(2026, (8,8,8))])
        charts = [candidate(i) for i in (4,5,6)]
        charts[1]["v2"]["dimensions"]["rhythm"] = 12
        pressure = course_precision(charts, model["precisionModel"])
        targets = {tier: {"minimumAccuracyRatio": .85, "maximumBadRatio": .02} for tier in ("pass","gold")}
        result = course_performance(charts, targets, pressure)
        self.assertAlmostEqual(result["pass"]["accuracy"], .85)
        self.assertLess(result["pass"]["songs"][1]["accuracy"], result["pass"]["songs"][0]["accuracy"])
        self.assertTrue(all(s["accuracy"] >= .75 for s in result["pass"]["songs"]))
        reversed_result = course_performance(list(reversed(charts)), targets, course_precision(list(reversed(charts)), model["precisionModel"]))
        self.assertAlmostEqual(result["pass"]["rating"], reversed_result["pass"]["rating"])
        self.assertEqual(allocate_ok(9, [10,1,1], [1,10,10]), [1,4,4])

    def test_raw_95_constant_is_not_a_low_accuracy_admission_gate(self):
        rows = [historical(2020, (8,8,8)), historical(2026, (8,8,8))]
        for row in rows:
            for tier, good, bad in (("pass",180,5),("gold",210,3)):
                row["profile"]["tiers"][tier] = normalize_conditions(
                    {"goodCountAtLeast":good,"badCountLessThan":bad}, [100]*3)
        model = build_grade_model("初段", rows)
        charts = [candidate(i) for i in (4,5,6)]
        for chart in charts:
            chart["v2"]["constants"]["main_constant"] = 11
        self.assertTrue(all(candidate_rejection(c, model) is None for c in charts))
        self.assertIsNone(evaluate_course(charts, model)[0])

    def test_generation_cannot_raise_accuracy_above_historical_envelope(self):
        model = build_grade_model("初段", [historical(2020, (8,8,8)), historical(2026, (8,8,8))])
        charts = [candidate(i) for i in (4,5,6)]
        for chart in charts:
            chart["v2"]["dimensions"]["rhythm"] = 0
        result = generate_conditions(charts, model)
        for tier in ("pass", "gold"):
            a = result["precisionAdjustment"][tier]
            low, high = model["conditionModel"][tier]["accuracyBoundaryRange"]
            self.assertGreaterEqual(a["minimumAccuracyRatio"], low-1e-12)
            self.assertLessEqual(a["minimumAccuracyRatio"], high + 1/600 + 1e-12)


if __name__ == "__main__":
    unittest.main()
