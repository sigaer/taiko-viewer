from __future__ import annotations

from copy import deepcopy
from itertools import permutations
import unittest
from unittest.mock import patch

from availability import SongTable, candidate_availability, match_listing
from conditions import normalize_conditions
from history import build_grade_model, evaluate_course, generate_conditions, roll_count
from precision import course_precision
from random_dan import VERSION, audit_grade, draw_course, draw_from_catalog, ordered_indices
from test_portraits import chart


def candidate(song_id, value=8):
    result = chart(value)
    result.update({"id": f"{song_id}:oni:100", "sourceId": song_id, "issues": [], "difficulty": "oni", "star": 9})
    result["v1"] = {"constant": value, "notes": 100, "usable": True, "status": "synthetic_test"}
    return result


def historical(year, values=(7, 8, 9)):
    charts = [candidate(i, value) for i, value in enumerate(values, 1)]
    tiers = {}
    for tier, good, bad, rolls in (("pass", 240, 5, [10, 12, 14]), ("gold", 270, 3, [12, 14, 16])):
        tiers[tier] = normalize_conditions({"soulGaugePercent": 100, "goodCountAtLeast": good,
                                           "badCountLessThan": bad, "drumrollCountAtLeast": rolls}, [100] * 3)
    profile = {"id": f"nijiiro:{year}:default:八段", "year": str(year), "grade": "八段", "region": "default",
               "source": {"file": f"{year}.json"}, "songs": [{"notes": 100} for _ in charts],
               "tiers": tiers, "conditionTemplateReady": False}
    return {"profile": profile, "charts": charts}


def model():
    return build_grade_model("八段", [historical(2020), historical(2026, (7.5, 8.5, 9.5))])


class AvailabilityTests(unittest.TestCase):
    def test_parser_keeps_title_and_unlock_scope_separate(self):
        text = '<table><tr><th> Test Song <span class="new">NEW!</span><span class="icoMedal">MEDAL(おに裏)</span><p>Artist</p></th><td></td><td>3</td><td>4</td><td>5</td><td>8</td><td>9</td><td></td></tr></table>'
        row = SongTable(text).rows[0]
        self.assertEqual(row["title"], "Test Song")
        self.assertEqual(row["levels"], [3, 4, 5, 8, 9])
        song = {"id": 1, "shelf_status": 0, "version": ["NAC"], "open_day": "1/1/2020"}
        self.assertIsNone(candidate_availability(song, row, "oni", "2026-11-12"))
        self.assertEqual(candidate_availability(song, row, "edit", "2026-11-12"), "unlock_required_or_uncertain")

    def test_unknown_region_removed_future_or_locked_never_enters_pool(self):
        song = {"shelf_status": 0, "version": ["NAC"], "open_day": "1/1/2020"}
        row = {"unlock": []}
        self.assertEqual(candidate_availability(song, None, "oni", "2026-11-12"), "jp_listing_unconfirmed")
        self.assertEqual(candidate_availability({**song, "shelf_status": 1}, row, "oni", "2026-11-12"), "not_active_arcade_catalog")
        self.assertEqual(candidate_availability({**song, "open_day": "1/1/2027"}, row, "oni", "2026-11-12"), "future_open_date")
        self.assertEqual(candidate_availability(song, {"unlock": ["CAMPAIGN"]}, "oni", "2026-11-12"), "unlock_required_or_uncertain")

    def test_exact_full_star_match_and_ambiguity_rejection(self):
        song = {"id": 1, "song_name_jp": "Ａ Song", **{f"level_{i}": n for i, n in enumerate((3, 4, 5, 8, 9), 1)}}
        page = {"url": "official", "rows": [{"title": "A Song", "levels": [3, 4, 5, 8, 9], "unlock": []}]}
        self.assertEqual(match_listing([song], [page])[0]["songId"], 1)
        self.assertEqual(match_listing([song, {**song, "id": 2}], [page]), [])
        self.assertEqual(match_listing([{**song, "level_5": 10}], [page]), [])


class HistoricalGradeTests(unittest.TestCase):
    def test_history_is_required_and_latest_year_does_not_define_the_model(self):
        with self.assertRaisesRegex(ValueError, "insufficient_history"):
            build_grade_model("八段", [historical(2026)])
        result = build_grade_model("八段", [historical(2020, (5, 6, 7)), historical(2022, (6, 7, 8)), historical(2026, (11, 12, 13))])
        self.assertEqual(result["portraitYears"], ["2020", "2022", "2026"])
        self.assertEqual(result["metrics"]["main_constant"]["center"], 7)
        self.assertEqual(result["conditionYears"], ["2020", "2022", "2026"])

    def test_same_year_region_duplicates_do_not_increase_year_weight(self):
        rows = [historical(2020), historical(2026, (9, 10, 11))]
        expected = build_grade_model("八段", rows)
        duplicate = deepcopy(rows[1])
        duplicate["profile"].update({"id": "nijiiro:2026:cn:八段", "region": "cn"})
        actual = build_grade_model("八段", list(reversed(rows + [duplicate])))
        self.assertEqual(actual["metrics"], expected["metrics"])
        self.assertEqual(actual["conditionModel"], expected["conditionModel"])
        self.assertEqual(actual["precisionModel"]["calibration"], expected["precisionModel"]["calibration"])
        self.assertIn("cn", actual["regions"])

    def test_portrait_and_judgment_history_have_independent_coverage(self):
        rows = [historical(2020), historical(2022), historical(2026)]
        rows[0]["charts"][0]["v2"] = None
        rows[2]["profile"]["tiers"]["pass"]["issues"].append({"code": "snapshot_value_conflict"})
        result = build_grade_model("八段", rows)
        self.assertEqual(result["portraitYears"], ["2022", "2026"])
        self.assertEqual(result["conditionYears"], ["2020", "2022"])
        self.assertEqual(result["historyAudit"][0]["portraitExclusion"], "incomplete_v2_or_timing")
        self.assertEqual(result["historyAudit"][2]["judgmentExclusion"], "snapshot_value_conflict")

    def test_bad_historical_roll_array_does_not_discard_valid_judgment_statistics(self):
        rows = [historical(2020), historical(2026)]
        rows[0]["profile"]["tiers"]["pass"]["raw"]["drumrollCountAtLeast"] = [10, 12]
        result = build_grade_model("八段", rows)
        self.assertEqual(result["conditionYears"], ["2020", "2026"])
        self.assertEqual(result["conditionModel"]["pass"]["minimumGoodRatio"], 0.8)
        self.assertTrue(all(not r["conditionSnapshotVerified"] for r in result["historyAudit"]))

    def test_whole_grade_fit_allows_complementary_songs_and_any_order(self):
        chosen = [candidate(i) for i in (4, 5, 6)]
        for c, value in zip(chosen, (5, 8, 11)):
            c["v2"]["dimensions"]["stamina"] = value
        scores = []
        for order in permutations(chosen):
            reason, fit, _ = evaluate_course(list(order), model())
            self.assertIsNone(reason)
            scores.append(fit["distance"])
        self.assertEqual(len(set(scores)), 1)

    def test_duration_is_a_soft_preference_instead_of_a_ten_percent_gate(self):
        chosen = [candidate(i) for i in (4, 5, 6)]
        for c in chosen:
            c["timing"]["chartDurationSeconds"] = 120
        self.assertIsNone(evaluate_course(chosen, model())[0])

    def test_wrong_whole_grade_and_outlier_peak_are_still_rejected(self):
        self.assertIsNotNone(evaluate_course([candidate(i, 1) for i in (4, 5, 6)], model())[0])
        chosen = [candidate(4, 7.5), candidate(5, 7.5), candidate(6, 15.5)]
        self.assertEqual(evaluate_course(chosen, model())[0], "single_chart_peak")

    def test_conditions_use_historical_ratios_and_generated_provenance(self):
        chosen = [candidate(i) for i in (4, 5, 6)]
        anchor = build_grade_model("八段", [historical(2020, (8, 8, 8)), historical(2026, (8, 8, 8))])
        result = generate_conditions(chosen, anchor)
        red, gold = result["tiers"]["pass"], result["tiers"]["gold"]
        self.assertEqual(red["raw"]["goodCountAtLeast"], 240)
        self.assertEqual(gold["raw"]["goodCountAtLeast"], 270)
        self.assertEqual(red["raw"]["badCountLessThan"], 5)
        self.assertEqual(result["goldComparison"]["status"], "consistent_under_modeled_scopes")
        self.assertTrue(all(not r["snapshotVerified"] for r in gold["rules"]))
        self.assertEqual(gold["status"], "generated_unvalidated")


class PrecisionTests(unittest.TestCase):
    def setUp(self):
        self.model = build_grade_model("八段", [historical(2020, (8, 8, 8)), historical(2026, (8, 8, 8))])
        self.chosen = [candidate(i) for i in (4, 5, 6)]

    def test_rhythm_and_complexity_adjust_good_requirements_monotonically(self):
        rows = [historical(2020, (8,8,8)), historical(2022, (8,8,8)), historical(2026, (8,8,8))]
        for row, goods in zip(rows, ((210,240), (240,270), (270,285))):
            for tier, good in zip(("pass","gold"), goods):
                row["profile"]["tiers"][tier] = normalize_conditions(
                    {"goodCountAtLeast": good, "badCountLessThan": 3 if tier == "gold" else 5}, [100]*3)
        varying = build_grade_model("八段", rows)
        base = generate_conditions(self.chosen, varying)
        for key in ("rhythm", "complex"):
            harder, easier = deepcopy(self.chosen), deepcopy(self.chosen)
            for c in harder:
                c["v2"]["dimensions"][key] += 1
            for c in easier:
                c["v2"]["dimensions"][key] -= 1
            high = generate_conditions(harder, varying)
            low = generate_conditions(easier, varying)
            for tier in ("pass", "gold"):
                field = "goodCountAtLeast"
                self.assertLess(high["tiers"][tier]["raw"][field], base["tiers"][tier]["raw"][field])
                self.assertGreater(low["tiers"][tier]["raw"][field], base["tiers"][tier]["raw"][field])
                self.assertEqual(high["tiers"][tier]["raw"]["badCountLessThan"], base["tiers"][tier]["raw"]["badCountLessThan"])

    def test_stamina_alone_does_not_modify_precision_conditions(self):
        before = generate_conditions(self.chosen, self.model)
        self.chosen[0]["v2"]["dimensions"]["stamina"] += 1
        after = generate_conditions(self.chosen, self.model)
        self.assertEqual(before["precisionAdjustment"], after["precisionAdjustment"])

    def test_precision_specialist_is_visible_with_the_same_mean_rhythm(self):
        even = course_precision(self.chosen, self.model["precisionModel"])
        for c, value in zip(self.chosen, (7, 7, 10)):
            c["v2"]["dimensions"]["rhythm"] = value
        specialist = course_precision(self.chosen, self.model["precisionModel"])
        self.assertGreater(specialist["vector"]["precisionHigh"], even["vector"]["precisionHigh"])
        self.assertGreater(specialist["vector"]["precisionConcentration"], even["vector"]["precisionConcentration"])
        self.assertGreater(specialist["songs"][2]["relativeErrorBudgetShare"], 1 / 3)
        self.assertAlmostEqual(sum(s["relativeErrorBudgetShare"] for s in specialist["songs"]), 1)

    def test_precision_roles_are_soft_and_conditions_are_order_independent(self):
        for c, value in zip(self.chosen, (7, 8, 9)):
            c["v2"]["dimensions"]["rhythm"] = value
        for order in permutations(self.chosen):
            result = generate_conditions(list(order), self.model)
            self.assertEqual(result["precisionAdjustment"], generate_conditions(self.chosen, self.model)["precisionAdjustment"])
            self.assertIsNone(evaluate_course(list(order), self.model)[0])
        self.assertIsNone(evaluate_course([candidate(i) for i in (7, 8, 9)], self.model)[0])

    def test_calibration_pairs_conditions_with_their_own_year_chart_portraits(self):
        rows = [historical(2020, (8, 8, 8)), historical(2026, (8, 8, 8))]
        for c in rows[1]["charts"]:
            c["v2"]["dimensions"]["rhythm"] = 10
        for row, good in zip(rows, (210, 270)):
            for tier in ("pass", "gold"):
                row["profile"]["tiers"][tier] = normalize_conditions(
                    {"goodCountAtLeast": good, "badCountLessThan": 3}, [100] * 3)
        first = build_grade_model("八段", rows)
        rows[0]["profile"]["tiers"], rows[1]["profile"]["tiers"] = rows[1]["profile"]["tiers"], rows[0]["profile"]["tiers"]
        swapped = build_grade_model("八段", rows)
        self.assertEqual(first["conditionModel"], swapped["conditionModel"])
        self.assertNotEqual(first["precisionModel"]["calibration"], swapped["precisionModel"]["calibration"])
        self.assertNotEqual(generate_conditions(self.chosen, first)["precisionAdjustment"],
                            generate_conditions(self.chosen, swapped)["precisionAdjustment"])

    def test_missing_or_conflicting_evidence_cannot_enter_paired_calibration(self):
        rows = [historical(2020), historical(2022), historical(2026)]
        rows[0]["charts"][0]["v2"] = None
        rows[2]["profile"]["tiers"]["pass"]["issues"].append({"code": "snapshot_value_conflict"})
        result = build_grade_model("八段", rows)
        self.assertEqual(result["precisionModel"]["pairedYears"], ["2022"])
        self.assertEqual(result["precisionModel"]["status"], "insufficient_paired_history")
        generated = generate_conditions(self.chosen, result)
        self.assertEqual(generated["basis"], "historical_medians_precision_pairing_unavailable")
        self.assertEqual(generated["precisionAdjustment"]["pass"]["changePercentagePoints"], 0)

    def test_extreme_precision_inputs_keep_physical_bounds_and_gold_stronger(self):
        for value in (0, 10000):
            for c in self.chosen:
                c["v2"]["dimensions"]["rhythm"] = value
            generated = generate_conditions(self.chosen, self.model)
            self.assertEqual(generated["goldComparison"]["status"], "consistent_under_modeled_scopes")
            self.assertGreaterEqual(generated["precision"]["mean"], 0.5)
            self.assertLessEqual(generated["precision"]["mean"], 2)
            for tier in generated["tiers"].values():
                self.assertGreaterEqual(tier["raw"]["goodCountAtLeast"], 0)
                self.assertLessEqual(tier["raw"]["goodCountAtLeast"], 300)

    def test_long_note_rules_are_independent_of_precision_adjustment(self):
        for c, value in zip(self.chosen, (0, 5, 0)):
            c["longNotes"].update({"yellowRollSeconds": 0, "balloonHits": value})
        for c in self.chosen:
            c["v2"]["dimensions"]["rhythm"] += 1
        generated = generate_conditions(self.chosen, self.model)
        self.assertEqual(generated["tiers"]["pass"]["raw"]["drumrollCountAtLeast"], [0, 4, 0])
        self.assertEqual(generated["tiers"]["gold"]["raw"]["drumrollCountAtLeast"], [0, 5, 0])
        self.assertEqual([r["songIndex"] for r in generated["initialDrumrollGrades"]], [1, 3])


class LongNoteTests(unittest.TestCase):

    def test_no_long_notes_starts_at_roll_gold_only(self):
        chosen = [candidate(i) for i in (4, 5, 6)]
        for c in chosen:
            c["longNotes"].update({"yellowRollSeconds": 0, "balloonHits": 0})
        result = generate_conditions(chosen, model())
        self.assertEqual(len(result["initialDrumrollGrades"]), 3)
        for tier in result["tiers"].values():
            self.assertEqual(tier["raw"]["drumrollCountAtLeast"], [0, 0, 0])
            self.assertTrue(all(r["initiallySatisfied"] for r in tier["rules"] if r["metric"] == "drumroll"))
            self.assertNotIn("initiallySatisfied", next(r for r in tier["rules"] if r["metric"] == "gauge"))

    def test_balloon_only_and_short_yellow_windows_never_reject_combinations(self):
        c = candidate(4)
        c["longNotes"].update({"yellowRollSeconds": 0, "balloonHits": 7})
        self.assertEqual(roll_count(30, c, "pass"), 6)
        self.assertEqual(roll_count(40, c, "gold"), 7)
        c["longNotes"].update({"yellowRollSeconds": 0.01, "balloonHits": 0})
        self.assertEqual(roll_count(1, c, "pass"), 1)
        c["longNotes"].update({"yellowRollSeconds": 2.685186, "balloonHits": 40})
        self.assertEqual(roll_count((86 - 40) / 2.685186, c, "gold"), 86)


class RequestDrawTests(unittest.TestCase):
    def setUp(self):
        self.model = model()
        self.pool = [candidate(i) for i in range(1, 13)]

    def test_distinct_index_unranking_covers_permutations(self):
        for n in (3, 4, 7):
            actual = {ordered_indices(i, n) for i in range(n * (n - 1) * (n - 2))}
            self.assertEqual(actual, set(permutations(range(n), 3)))

    def test_request_seed_replays_and_cache_is_not_mutated(self):
        original = deepcopy(self.pool)
        result = draw_course(self.model, self.pool, "request")
        self.assertEqual(result, draw_course(self.model, list(reversed(self.pool)), "request"))
        self.assertEqual(result["status"], "sampled")
        self.assertEqual(result["attempts"], 1)
        self.assertEqual(len(set(result["course"]["chartIds"])), 3)
        self.assertTrue(self.pool == original, "request mutates cached portraits")

    def test_new_seeds_and_first_songs_are_diverse_without_position_templates(self):
        with patch("random_dan.secrets.token_hex", side_effect=["a", "b"]):
            self.assertNotEqual(draw_course(self.model, self.pool)["seed"], draw_course(self.model, self.pool)["seed"])
        results = [draw_course(self.model, self.pool, str(i)) for i in range(30)]
        self.assertGreater(len({r["course"]["chartIds"][0] for r in results}), 5)
        self.assertGreater(len({tuple(r["course"]["chartIds"]) for r in results}), 20)

    def test_same_song_different_difficulties_cannot_repeat(self):
        pool = [candidate(i) for i in (4, 5, 6)]
        for c in pool:
            c["sourceId"] = 4
        result = draw_course(self.model, pool, "request")
        self.assertEqual(result["status"], "no_feasible_combination")
        self.assertEqual(result["attempts"], 6)
        self.assertEqual(result["rejectionCounts"]["same_song_different_difficulty"], 6)

    def test_budget_exhaustion_and_empty_pool_are_distinguished(self):
        pool = [candidate(i) for i in (4, 5, 6)]
        for c in pool:
            c["sourceId"] = 4
        result = draw_course(self.model, pool, "request", 2)
        self.assertEqual(result["status"], "search_budget_exhausted")
        self.assertEqual(result["attempts"], 2)
        self.assertEqual(draw_course(self.model, [], "request")["status"], "no_feasible_combination")

    def test_historical_originals_are_allowed_in_the_common_pool(self):
        result = draw_course(self.model, [candidate(i) for i in (1, 2, 3)], "originals")
        self.assertEqual(result["status"], "sampled")

    def test_runtime_catalog_has_grade_models_and_chart_pools(self):
        catalog = {"schemaVersion": "dojo-random-runtime-v2", "modelVersion": VERSION, "buildIdentity": "test",
                   "availabilityAsOf": "2026-11-12", "charts": self.pool,
                   "gradeModels": {self.model["id"]: {"model": self.model, "candidateChartIds": [c["id"] for c in self.pool]}}}
        result = draw_from_catalog(catalog, self.model["id"], "catalog")
        self.assertEqual(result["status"], "sampled")
        self.assertEqual(result["historyYears"], ["2020", "2026"])
        self.assertEqual(result["buildIdentity"], "test")
        with self.assertRaisesRegex(ValueError, "unknown_grade_model"):
            draw_from_catalog(catalog, "nijiiro:2026:jp:八段")

    def test_audit_reports_observed_acceptances_not_total_feasible_count(self):
        result = audit_grade(self.model, self.pool[:4], "audit")
        self.assertEqual(result["examined"], 24)
        self.assertEqual(result["acceptedInSample"], 24)
        self.assertNotIn("accepted", result)

    def test_request_bounds_and_bad_quality_are_enforced(self):
        for seed, limit in (("", 1), ("x" * 129, 1), ("seed", 0), ("seed", 4097)):
            with self.subTest(limit=limit), self.assertRaises(ValueError):
                draw_course(self.model, self.pool, seed, limit)
        self.pool[0]["timing"]["status"] = "unavailable"
        with self.assertRaisesRegex(ValueError, "ineligible_candidate_chart"):
            draw_course(self.model, self.pool, "bad")


if __name__ == "__main__":
    unittest.main()
