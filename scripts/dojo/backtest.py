"""Nested year holdout for level evidence; no player pass-rate claims."""
from __future__ import annotations

from collections import defaultdict
import math

from history import build_grade_model, course_distances, evaluate_course
from portraits import aggregate_course
from v1 import V1_POLICY, course_v1


def summarize(cases, weights, grades, star_gate=False):
    counts = defaultdict(lambda: {"total": 0, "correct": 0, "indexError": 0, "unclassified": 0})
    predictions = []
    for case, weight in zip(cases, weights):
        ranked = []
        for grade in grades:
            item = case["distances"][grade]
            if star_gate and not item["starEligible"]:
                continue
            score = math.sqrt(weight*item["v1"]**2+(1-weight)*item["v2"]**2)
            ranked.append((score, grades.index(grade), grade))
        guess = min(ranked)[2] if ranked else None
        truth = case["grade"]
        item = counts[truth]
        item["total"] += 1
        item["correct"] += guess == truth
        item["unclassified"] += guess is None
        item["indexError"] += abs(grades.index(guess)-grades.index(truth)) if guess else len(grades)
        predictions.append({"profileId": case["profileId"], "year": case["year"], "grade": truth,
                            "prediction": guess, "v1Weight": weight})
    total = sum(x["total"] for x in counts.values())
    correct = sum(x["correct"] for x in counts.values())
    return {"total": total, "correct": correct, "accuracy": correct/total if total else None,
            "macroAccuracy": sum(x["correct"]/x["total"] for x in counts.values())/len(counts) if counts else None,
            "meanSupportedGradeIndexError": sum(x["indexError"] for x in counts.values())/total if total else None,
            "byGrade": dict(counts), "predictions": predictions}


def select_weight(cases, grades):
    if not cases:
        raise ValueError("no_common_holdout_cases")
    results = [(w,summarize(cases,[w]*len(cases),grades)) for w in V1_POLICY["weightCandidates"]]
    # Choose on ungated distances, so the known star ceiling cannot conceal
    # whether the added constant system contributes independent information.
    best = min(results, key=lambda x: (-x[1]["macroAccuracy"], x[1]["meanSupportedGradeIndexError"], x[0]))
    return best[0], [{"v1Weight": w, **{k:v for k,v in stats.items() if k != "predictions"}} for w,stats in results]


def previous_gate_reason(charts, model, scores):
    """v7 gates on the SAME training rows/weight, isolating the rule change."""
    if any(c["difficulty"] not in model["historicalDifficulties"] for c in charts):
        return "historically_unrepresented_difficulty"
    from history import candidate_rejection
    if any(candidate_rejection(c,model) for c in charts):
        return "single_chart_peak"
    if model["matchingWeights"]["v1"] > 0:
        low,high=model["v1Model"]["meanRange"]
        if not low-1e-9 <= scores["v1Values"]["mean"] <= high+1e-9:
            return "whole_grade_v1_level"
    low,high=model["performanceMeanRange"]
    if not low<=scores["values"]["target_rating_pass"]<=high:
        return "whole_grade_target_level"
    if any(scores["aggregate"]["dimensions"][k]["max"]>limit for k,limit in model["dimensionPeakLimits"].items()):
        return "single_dimension_peak"
    w=model["matchingWeights"]["v1"]
    d=math.sqrt((w*scores["v1"]**2 if w else 0)+(1-w)*scores["v2Base"]**2)
    return "whole_grade_distance" if d>1 else None


def calibrate_matching(rows, grades):
    years = sorted({r["profile"]["year"] for r in rows})
    model_cache, fold_cache = {}, {}
    exclusions, training_exclusions = [], []

    def train(excluded):
        key = tuple(sorted(excluded))
        if key not in model_cache:
            selected = [r for r in rows if r["profile"]["year"] not in excluded]
            models = {}
            for g in grades:
                try:
                    models[g] = build_grade_model(g,[r for r in selected if r["profile"]["grade"]==g],v1_weight=0)
                except ValueError as exc:
                    if not str(exc).startswith("insufficient_history_for_"):
                        raise
                    training_exclusions.append({"excludedYears":list(key),"grade":g,"reason":str(exc)})
                    models = None
                    break
            model_cache[key] = models
        return model_cache[key]

    def fold(held_year, outer_excluded=()):
        key = held_year, tuple(sorted(outer_excluded))
        if key in fold_cache:
            return fold_cache[key]
        models = train({held_year,*outer_excluded})
        if models is None:
            fold_cache[key] = []
            return []
        result = []
        for row in rows:
            p,charts = row["profile"],row["charts"]
            if p["year"] != held_year:
                continue
            aggregate = aggregate_course(charts)
            reason = ("v1_course_incomplete" if course_v1(charts) is None else
                      "v2_course_incomplete" if aggregate is None or aggregate["load"]["status"] != "descriptive_proxy" else
                      "training_v1_history_incomplete" if any(m["v1Model"]["status"]!="ready" for m in models.values()) else None)
            if reason:
                if not outer_excluded:
                    exclusions.append({"profileId":p["id"],"year":held_year,"reason":reason})
                continue
            distances = {}
            for grade,m in models.items():
                scores = course_distances(charts,m)
                distances[grade] = {"v1":scores["v1"],"v2":scores["v2"],
                    "starEligible": all(c["star"] is not None and m["candidateStarRange"][0]<=c["star"]<=m["candidateStarRange"][1]
                                        for c in charts)}
            result.append({"profileId":p["id"],"year":held_year,"grade":p["grade"],"distances":distances})
        fold_cache[key] = result
        return result

    cases = [case for y in years for case in fold(y)]
    selected, search = select_weight(cases,grades)
    outer_weights, audits = {}, []
    for year in years:
        inner = [case for held in years if held != year for case in fold(held,(year,))]
        weight, tuning = select_weight(inner,grades)
        outer_weights[year] = weight
        audits.append({"heldOutYear":year,"weightSelectionYears":sorted({x["year"] for x in inner}),
                       "trainingYears":[y for y in years if y!=year],"selectedV1Weight":weight,
                       "innerCommonCases":len(inner),"weightSearch":tuning})
    row_index = {r["profile"]["id"]:r for r in rows}
    admissions, cross_grade = [], {"adjacent":[],"distant":[]}
    for case in cases:
        year,grade = case["year"],case["grade"]
        model = train({year})[grade]
        w = outer_weights[year]
        model = {**model,"matchingWeights":{"v1":w,"v2":1-w}}
        rejection,fit,_ = evaluate_course(row_index[case["profileId"]]["charts"],model)
        admissions.append({"profileId":case["profileId"],"year":year,"grade":grade,
                           "admitted":rejection is None,"rejection":rejection,
                           "distance":fit.get("distance") if fit else None,
                           "softPeakPenalty":fit.get("softPeakPenalty") if fit else None,
                           "singleRejections":fit.get("singleRejections",[]) if fit else []})
        charts=row_index[case["profileId"]]["charts"]
        for target in grades:
            gap=abs(grades.index(grade)-grades.index(target))
            if not gap: continue
            target_model={**train({year})[target],"matchingWeights":{"v1":w,"v2":1-w}}
            scores=course_distances(charts,target_model)
            old_reason=previous_gate_reason(charts,target_model,scores)
            new_reason,_,_=evaluate_course(charts,target_model)
            cross_grade["adjacent" if gap==1 else "distant"].append({
                "profileId":case["profileId"],"sourceGrade":grade,"targetGrade":target,
                "previousRuleAccepted":old_reason is None,"newRuleAccepted":new_reason is None,
                "previousReason":old_reason,"newReason":new_reason})
    arms = {"v1_only":[1.0]*len(cases),"v2_only":[0.0]*len(cases),
            "hybrid":[outer_weights[c["year"]] for c in cases]}
    return {"schemaVersion":"dojo-hybrid-backtest-v1","selectedV1Weight":selected,
            "grades":list(grades),"years":years,"commonCases":len(cases),"excluded":exclusions,
            "withoutStarGate":{name:summarize(cases,weights,grades) for name,weights in arms.items()},
            "withSharedStarGate":{name:summarize(cases,weights,grades,True) for name,weights in arms.items()},
            "productionWeightSearch":search,"outerFolds":audits,
            "trainingFoldExclusions":training_exclusions,
            "heldOutAdmission":{"admitted":sum(x["admitted"] for x in admissions),
                                "total":len(admissions),"cases":admissions},
            "crossGradeDiagnostics":{
                name:{"total":len(items),"previousRuleAccepted":sum(x["previousRuleAccepted"] for x in items),
                      "newRuleAccepted":sum(x["newRuleAccepted"] for x in items),
                      "newlyAccepted":sum(x["newRuleAccepted"] and not x["previousRuleAccepted"] for x in items),
                      "newlyRejected":sum(x["previousRuleAccepted"] and not x["newRuleAccepted"] for x in items),
                      "cases":items} for name,items in cross_grade.items()},
            "crossGradeScope":"same held-out course reused with target-generated exams; v7/v8 rules compared on same training/weights; overlap diagnostic, not observed false-positive rate",
            "scope":"common complete V1/V2 historical courses; eight supported grades; equal grades in tuning; nested year holdout",
            "limitations":["small imported historical sample; source conditions include unverified scope assumptions",
                           "v8 rules were developed from v7 holdout errors; repeated development benchmark is not external validation",
                           "V1 and V2 constants are current catalog values, not period-specific snapshots",
                           "songs recurring in other years remain in training; this tests year transfer, not unseen-song generalization",
                           "nearest-grade portrait ranking is not pass probability or an admission-recall guarantee"]}
