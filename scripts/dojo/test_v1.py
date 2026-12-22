from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest

from backtest import calibrate_matching
from history import build_grade_model, candidate_rejection, evaluate_course, judgment_sample
from conditions import normalize_conditions
from test_random_dan import candidate, historical
from v1 import v1_catalog, join_v1


class V1EvidenceTests(unittest.TestCase):
    def test_bad_note_counts_and_sub75_conditions_never_calibrate_the_v2_proxy(self):
        row=historical(2022)
        row['profile']['songs'][2]['notes']=128183
        self.assertEqual(judgment_sample(row['profile'],row['charts'])[1],'invalid_historical_notes')
        row=historical(2022)
        row['charts'][0]['issues'].append('v2_note_count_mismatch')
        self.assertEqual(judgment_sample(row['profile'],row['charts'])[1],'historical_note_count_conflict')
        row=historical(2022)
        for tier in ('pass','gold'):
            row['profile']['tiers'][tier]=normalize_conditions({'goodCountAtLeast':10,'badCountLessThan':5},[100]*3)
        self.assertEqual(judgment_sample(row['profile'],row['charts'])[1],'historical_accuracy_outside_v2_domain')

    def catalog(self,rows,reference=None):
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/'rating.json'
            path.write_text(json.dumps({'songs':rows}))
            return v1_catalog(path,{1:{'level_4':7,'level_5':9,'max_combo':[0,0,0,100,200]}},reference)

    def test_reviewed_integer_constant_is_admitted_only_when_reference_matches(self):
        row={'id':1,'level':4,'score':7,'combo':100,'url':'https://fumen-database.com/song/1-4/'}
        reference={'schemaVersion':'dojo-v1-reference-v1','records':[
            {'songId':1,'difficulty':'oni','constant':7,'notes':100,'star':7,'source':row['url']}]}
        rows,_=self.catalog({'song':row},reference)
        self.assertTrue(rows[(1,'oni')]['usable'])
        self.assertTrue(rows[(1,'oni')]['independentlyVerified'])
        with self.assertRaisesRegex(ValueError,'reference_conflict'):
            self.catalog({'song':{**row,'score':7.1}},reference)

    def test_star_fallback_is_preserved_but_not_counted_as_independent_evidence(self):
        rows,audit=self.catalog({'song':{'id':1,'level':4,'score':7,'combo':100,
                                         'url':'https://fumen-database.com/song/1-4/'}})
        self.assertFalse(rows[(1,'oni')]['usable'])
        self.assertEqual(rows[(1,'oni')]['constant'],7)
        self.assertEqual(audit,{'star_fallback_unresolved':1})

    def test_same_id_different_difficulty_never_crosses_notes_or_source_identity(self):
        rows,_=self.catalog({'oni':{'id':1,'level':4,'score':7.2,'combo':100,
                                  'url':'https://fumen-database.com/song/1-4/'},
                            'edit':{'id':1,'level':5,'score':9.4,'combo':200,
                                   'url':'https://fumen-database.com/song/1-5/'}})
        self.assertEqual(join_v1(candidate(1),rows)['constant'],7.2)
        wrong=candidate(1)
        wrong['notes']=200
        self.assertFalse(join_v1(wrong,rows)['usable'])
        self.assertEqual(join_v1(wrong,rows)['status'],'chart_notes_mismatch')
        self.assertEqual(join_v1(candidate(2),rows)['status'],'v1_missing')
        bad,_=self.catalog({'oni':{'id':1,'level':4,'score':7.2,'combo':100,
                                 'url':'https://fumen-database.com/song/2-4/'}})
        self.assertFalse(bad[(1,'oni')]['usable'])

    def test_duplicate_chart_identity_fails_instead_of_selecting_last_row(self):
        item={'id':1,'level':4,'score':7.2,'combo':100,'url':'https://fumen-database.com/song/1-4/'}
        with self.assertRaisesRegex(ValueError,'duplicate_v1'):
            self.catalog({'first':item,'second':item})

    def test_initial_dan_cannot_admit_star8_even_when_all_constants_are_low(self):
        rows=[historical(2020),historical(2026)]
        for row in rows:
            for chart in row['charts']:
                chart['star']=7
        model=build_grade_model('初段',rows)
        chart=candidate(4,7)
        chart['star']=8
        self.assertEqual(model['candidateStarRange'][1],7)
        self.assertEqual(candidate_rejection(chart,model),'single_chart_star')

    def test_one_strong_v1_chart_cannot_be_hidden_by_two_weak_charts(self):
        model=build_grade_model('八段',[historical(2020,(8,8,8)),historical(2026,(8,8,8))])
        charts=[candidate(i) for i in (4,5,6)]
        for chart,value in zip(charts,(7.5,7.5,9)):
            chart['v1']['constant']=value
        self.assertEqual(sum(c['v1']['constant'] for c in charts)/3,8)
        self.assertEqual(candidate_rejection(charts[2],model),'single_chart_v1_level')
        self.assertEqual(evaluate_course(charts,model)[0],'single_chart_peak')

    def test_v1_can_reject_a_weaker_trio_when_v2_portraits_match(self):
        model=build_grade_model('八段',[historical(2020,(8,8,8)),historical(2026,(8,8,8))])
        charts=[candidate(i) for i in (4,5,6)]
        for chart in charts:
            chart['v1']['constant']=7.5
        self.assertIsNotNone(evaluate_course(charts,model)[0])
        self.assertIsNone(evaluate_course([candidate(i) for i in (4,5,6)],model)[0])

    def test_small_v1_mean_deviation_is_scored_without_a_minmax_veto(self):
        model=build_grade_model('八段',[historical(2020,(8,8,8)),historical(2026,(8,8,8))])
        charts=[candidate(i) for i in (4,5,6)]
        for c in charts: c['v1']['constant']=7.87
        reason,fit,_=evaluate_course(charts,model)
        self.assertLess(fit['v1Values']['mean'],model['v1Model']['meanRange'][0])
        self.assertIsNone(reason)
        self.assertGreater(fit['componentDistances']['v1'],0)

    def test_one_precision_specialist_peak_is_soft_but_extreme_profiles_still_fail(self):
        model=build_grade_model('八段',[historical(2020,(8,8,8)),historical(2026,(8,8,8))])
        charts=[candidate(i) for i in (4,5,6)]
        charts[0]['v2']['dimensions']['rhythm']=10
        reason,fit,_=evaluate_course(charts,model)
        self.assertIsNone(reason)
        self.assertGreater(fit['softPeakPenalty'],0)
        self.assertGreater(fit['componentDistances']['v2'],fit['v2BaseDistance'])
        charts[0]['v2']['dimensions']['rhythm']=100
        self.assertIsNotNone(evaluate_course(charts,model)[0])

    def test_unseen_edit_category_does_not_reject_equivalent_chart(self):
        model=build_grade_model('八段',[historical(2020),historical(2026)])
        chosen=[candidate(i) for i in (4,5,6)]
        chosen[0]['difficulty']='edit'
        chosen[0]['id']='4:edit:100'
        self.assertNotIn('edit',model['historicalDifficulties'])
        self.assertIsNone(candidate_rejection(chosen[0],model))
        self.assertIsNone(evaluate_course(chosen,model)[0])

    def test_absent_v1_never_becomes_a_zero_valued_matching_component(self):
        rows=[historical(2020),historical(2026)]
        rows[0]['charts'][0]['v1']['usable']=False
        with self.assertRaisesRegex(ValueError,'insufficient_v1_history'):
            build_grade_model('八段',rows)
        model=build_grade_model('八段',[historical(2020),historical(2026)])
        chart=candidate(4)
        chart['v1']['usable']=False
        self.assertEqual(candidate_rejection(chart,model),'v1_evidence_unavailable')


class YearHoldoutTests(unittest.TestCase):
    def test_outer_year_is_excluded_from_weight_selection_and_independent_v1_signal_helps(self):
        grades=('初段','三段','五段')
        rows=[]
        for year in (2020,2021,2022,2023):
            for grade,value in zip(grades,(6,8,10)):
                row=historical(year,(8,8,8))
                row['profile'].update({'grade':grade,'id':f'{year}:{grade}'})
                for chart in row['charts']:
                    chart['v1']['constant']=value
                    chart['star']=7
                rows.append(row)
        original=deepcopy(rows)
        result=calibrate_matching(rows,grades)
        self.assertEqual(result['commonCases'],12)
        self.assertEqual(result['withoutStarGate']['hybrid']['accuracy'],1)
        self.assertLess(result['withoutStarGate']['v2_only']['accuracy'],1)
        for fold in result['outerFolds']:
            self.assertNotIn(fold['heldOutYear'],fold['weightSelectionYears'])
            self.assertNotIn(fold['heldOutYear'],fold['trainingYears'])
        self.assertEqual(rows,original)


if __name__=='__main__':
    unittest.main()
