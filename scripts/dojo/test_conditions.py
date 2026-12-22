from __future__ import annotations

from copy import deepcopy
from itertools import product
import random
import unittest

from conditions import compare_gold, normalize_conditions
from snapshot import page_evidence


def evidence_page(html: str) -> dict:
    return {"sections": [{"blocks": [{"html": html}]}]}


class ConditionTests(unittest.TestCase):
    def test_exclusive_limits_and_zero_error_gold(self):
        model = normalize_conditions({"okCountLessThan": 1, "badCountLessThan": 1}, [100, 200, 300])
        self.assertEqual(model["features"]["judgment"]["minimumGood"], 600)
        self.assertEqual(model["features"]["judgment"]["minimumGoodRatio"], 1)
        self.assertTrue(all(r["inclusiveBound"] == 0 for r in model["rules"]))

    def test_real_2026_seven_dan_budget(self):
        model = normalize_conditions({"soulGaugePercent": 99, "okCountLessThan": 285,
                                      "badCountLessThan": 16, "drumrollCountAtLeast": [86, 89, 10]},
                                     [799, 733, 759])
        features = model["features"]
        self.assertEqual(features["judgment"]["minimumGood"], 1992)
        self.assertEqual(features["judgment"]["maxOk"], 284)
        self.assertEqual(features["judgment"]["maxBad"], 15)
        self.assertIsNone(features["drumroll"]["requiredHitsPerSecond"])

    def test_per_song_limits_cannot_be_reallocated(self):
        model = normalize_conditions({"okCountLessThan": [18, 25, 30], "badCountLessThan": 8}, [529, 1059, 938])
        judgment = model["features"]["judgment"]
        self.assertEqual(judgment["maxOk"], 70)
        self.assertEqual(judgment["minimumGood"], 2449)
        self.assertEqual([p["maxOk"] for p in judgment["perSong"]], [17, 24, 29])

    def test_missing_metric_is_unconstrained_not_zero(self):
        features = normalize_conditions({"okCountLessThan": 1}, [10, 10, 10])["features"]["judgment"]
        self.assertEqual(features["maxBad"], 30)
        self.assertEqual(features["minimumGood"], 0)
        features = normalize_conditions({"soulGaugePercent": 100, "hitCountAtLeast": 50}, [10, 10, 10])["features"]
        self.assertIsNone(features["judgment"]["minimumGoodRatio"])
        self.assertIsNone(features["hits"]["judgmentRatioEquivalent"])

    def test_rejects_bad_inputs_without_silent_coercion(self):
        invalid = ({"okCountLessThan": 0}, {"okCountLessThan": True}, {"okCountLessThan": "5"},
                   {"okCountLessThan": [1, 2]}, {"soulGaugePercent": 101}, {"unknownExam": 5},
                   {"goodCountAtLeast": [11, 1, 1]}, {"soulGaugePercent": [90, 90, 90]})
        for raw in invalid:
            with self.subTest(raw=raw):
                result = normalize_conditions(raw, [10, 10, 10])
                self.assertEqual(result["status"], "invalid")
                self.assertIsNone(result["features"])
        self.assertEqual(normalize_conditions({}, [10, 10, 10])["status"], "invalid")
        self.assertEqual(normalize_conditions({"okCountLessThan": 1}, [0, 10, 10])["status"], "invalid")

    def test_preserves_raw_inputs_and_does_not_inherit_gold(self):
        raw = {"okCountLessThan": [10, 20, 30], "badCountLessThan": 5}
        before = deepcopy(raw)
        red = normalize_conditions(raw, [100, 100, 100])
        gold = normalize_conditions({"okCountLessThan": [8, 15, 25]}, [100, 100, 100])
        self.assertEqual(raw, before)
        self.assertEqual(compare_gold(red, gold)["status"], "not_comparable")
        weak = normalize_conditions({"okCountLessThan": [12, 20, 30], "badCountLessThan": 5}, [100, 100, 100])
        self.assertEqual(compare_gold(red, weak)["status"], "conflict")

    def test_integer_bounds_against_exhaustive_score_enumeration(self):
        rng = random.Random(20261109)
        for case in range(100):
            notes = [rng.randint(1, 4) for _ in range(3)]
            raw = {}
            for field in ("okCountLessThan", "badCountLessThan", "goodCountAtLeast"):
                upper = field != "goodCountAtLeast"
                if rng.choice((True, False)):
                    raw[field] = [rng.randint(0, n) + int(upper) for n in notes]
                else:
                    raw[field] = rng.randint(0, sum(notes)) + int(upper)
            result = normalize_conditions(raw, notes)
            rules = result["rules"]
            choices = [[{"good": n - o - b, "ok": o, "bad": b}
                        for o in range(n + 1) for b in range(n - o + 1)] for n in notes]
            feasible = []
            for scores in product(*choices):
                accepted = True
                for rule in rules:
                    metric = rule["metric"]
                    actual = scores[rule["songIndex"] - 1][metric] if rule["scope"] == "song" else sum(s[metric] for s in scores)
                    if not (actual < rule["threshold"] if rule["operator"] == "<" else actual >= rule["threshold"]):
                        accepted = False
                        break
                if accepted:
                    feasible.append(scores)
            features = result["features"]["judgment"]
            with self.subTest(case=case):
                self.assertEqual(features["minimumGood"], min(sum(s["good"] for s in row) for row in feasible))
                for metric, output in (("ok", "maxOk"), ("bad", "maxBad")):
                    self.assertEqual(features[output], max(sum(s[metric] for s in row) for row in feasible))
                    for index in range(3):
                        self.assertEqual(features["perSong"][index][output], max(row[index][metric] for row in feasible))
                for index in range(3):
                    self.assertEqual(features["perSong"][index]["minimumGood"], min(row[index]["good"] for row in feasible))

    def test_joint_caps_do_not_double_count_song_capacity(self):
        # Both error budgets concentrate in song 1; total possible errors is 3,
        # not the sum of the independently attainable maxima (3 + 3).
        features = normalize_conditions({"okCountLessThan": [4, 1, 1], "badCountLessThan": [4, 1, 1]}, [3, 3, 3])["features"]["judgment"]
        self.assertEqual(features["maxOk"], 3)
        self.assertEqual(features["maxBad"], 3)
        self.assertEqual(features["maxNonGood"], 3)
        self.assertEqual(features["minimumGood"], 6)

    def test_gold_comparison_preserves_scope_implications(self):
        red = normalize_conditions({"okCountLessThan": 88, "badCountLessThan": 7}, [840, 839, 747])
        gold = normalize_conditions({"okCountLessThan": [13, 13, 12], "badCountLessThan": 3}, [840, 839, 747])
        self.assertEqual(compare_gold(red, gold)["status"], "consistent_under_modeled_scopes")
        red = normalize_conditions({"okCountLessThan": [10, 10, 10]}, [100, 100, 100])
        gold = normalize_conditions({"okCountLessThan": 25}, [100, 100, 100])
        self.assertEqual(compare_gold(red, gold)["status"], "conflict")


class SnapshotTests(unittest.TestCase):
    def test_equal_per_song_values_restore_scope_lost_by_compression(self):
        html = '<table><tr><td></td><td>条件1</td></tr><tr><td rowspan="3">合格条件</td><td>連打数10打以上</td></tr><tr><td>連打数10打以上</td></tr><tr><td>連打数10打以上</td></tr></table>'
        evidence = page_evidence(evidence_page(html))["pass"]
        model = normalize_conditions({"drumrollCountAtLeast": 10}, [100, 100, 100], evidence)
        self.assertEqual(model["status"], "snapshot_consistent")
        self.assertEqual([r["songIndex"] for r in model["rules"]], [1, 2, 3])
        self.assertEqual(model["features"]["drumroll"]["minimumCount"], 30)
        self.assertEqual(model["raw"]["drumrollCountAtLeast"], 10)

    def test_shared_cell_is_total_even_with_three_rows(self):
        html = '<table><tr><td>条件1</td></tr><tr><td rowspan="3">合格条件</td><td rowspan="3">不可3未満</td><td>連打数10打以上</td></tr><tr><td>連打数20打以上</td></tr><tr><td>連打数30打以上</td></tr></table>'
        evidence = page_evidence(evidence_page(html))["pass"]
        self.assertEqual(evidence["badCountLessThan"]["scope"], "course_total")
        self.assertEqual(evidence["drumrollCountAtLeast"]["scope"], "song")

    def test_inclusive_snapshot_difference_is_reported_not_repaired(self):
        html = '<table><tr><td>条件1</td></tr><tr><td>合格条件</td><td>可283以下</td></tr></table>'
        evidence = page_evidence(evidence_page(html))["pass"]
        model = normalize_conditions({"okCountLessThan": 283}, [100, 100, 100], evidence)
        self.assertEqual(model["rules"][0]["inclusiveBound"], 282)
        self.assertTrue(any(p["code"] == "snapshot_value_conflict" for p in model["issues"]))
        self.assertEqual(model["status"], "review_required")

    def test_unsupported_snapshot_exam_blocks_template_readiness(self):
        html = '<table><tr><td>条件1</td></tr><tr><td>合格条件</td><td>不可3未満</td><td>スコア1000000点以上</td></tr></table>'
        evidence = page_evidence(evidence_page(html))["pass"]
        model = normalize_conditions({"badCountLessThan": 3}, [100, 100, 100], evidence)
        self.assertEqual(model["status"], "review_required")
        self.assertEqual(model["issues"][0]["code"], "snapshot_unparsed_cells")


if __name__ == "__main__":
    unittest.main()
