#!/usr/bin/env python3
"""Read-only matched comparisons for local Goku records; run with run_qa.sh.

The two original anchors and the matching Brain Fluid Explosion Girl roll
conditions are user-confirmed. Local consistency is
an eligibility check, not independent evidence that every TJA is correct.
"""
from __future__ import annotations
import argparse
import collections
import bisect
import importlib.util
import itertools
import json
from pathlib import Path
import sys

import numpy as np

from goku_local_constraints import DATA, FACTORS, TJAS, load_local
from goku_formula_backtest import COURSES, digest, read_tja
from goku_bpm_backtest import PARSER, arrays, metrics, save_json

ANCHORS = {(1165, 4), (236, 4), (310, 4), (310, 5)}


def enrich(rows):
    """Read chart-only scroll, note-neighborhood and measure resolution features."""
    spec = importlib.util.spec_from_file_location('controlled_tja_parser', PARSER)
    parser = importlib.util.module_from_spec(spec); sys.modules[spec.name] = parser; spec.loader.exec_module(parser)
    by_path = collections.defaultdict(list)
    for r in rows:
        by_path[r['tja_path']].append(r)
    for path, rs in by_path.items():
        text = read_tja(TJAS/path); lines = text.splitlines()
        wanted = {COURSES[r['level']-1]:r for r in rs}
        for block in parser._split_courses(lines):
            key = parser._COURSE_KEY.get(block.name, block.name)
            if key not in wanted:
                continue
            row = wanted.pop(key); _, paths = parser._expand_branches(block.chart_lines)
            bpm = parser._find_global_bpm(lines); ratio = 1.; now = 0.; scroll = 1.; gogo = False
            active = None; notes = []; rolls = []; big_notes = 0; gogo_notes = 0
            scroll_valid = True
            for mi, measure in enumerate(parser._build_measures(paths['M']), 1):
                slots = sum(len(c.text) for c in measure.components if isinstance(c, parser._NoteChunk))
                this_ratio = ratio
                for c in measure.components:
                    if isinstance(c, parser._NoteChunk) and c.text: break
                    if isinstance(c, parser._Command) and c.name == 'MEASURE':
                        this_ratio = parser._parse_measure_ratio(c.arg, ratio)
                beat_slot = 4*this_ratio/slots if slots else 0
                for c in measure.components:
                    if isinstance(c, parser._Command):
                        if c.name == 'BPMCHANGE': bpm = parser._parse_float(c.arg, bpm)
                        elif c.name == 'MEASURE': ratio = parser._parse_measure_ratio(c.arg, ratio)
                        elif c.name == 'DELAY': now += max(0., parser._parse_float(c.arg, 0))
                        elif c.name == 'GOGOSTART': gogo = True
                        elif c.name == 'GOGOEND': gogo = False
                        elif c.name == 'SCROLL':
                            try: scroll = float(c.arg)
                            except ValueError: scroll_valid = False
                        continue
                    for ch in c.text:
                        if ch in '1234':
                            notes.append(now); big_notes += ch in '34'; gogo_notes += gogo
                        if ch in '5679' and active is None:
                            active = dict(start=now, type=ch, scroll_start=scroll, measure_ratio_start=this_ratio,
                                          step_start=beat_slot*60/bpm, start_measure=mi)
                        elif ch == '8' and active is not None:
                            active.update(end=now, scroll_end=scroll, measure_ratio_end=this_ratio,
                                          step_end=beat_slot*60/bpm, end_measure=mi)
                            if active['type'] in '56': rolls.append(active)
                            active = None
                        now += beat_slot*60/bpm
                if not slots: now += this_ratio*240/bpm
            if len(rolls) != row['m'] or len(notes) != row['N']:
                raise ValueError('enrichment count mismatch')
            for q, extra in zip(row['detailed_rolls'], rolls):
                if abs(q['start']-extra['start']) > 1e-6 or abs(q['end']-extra['end']) > 1e-6:
                    raise ValueError('enrichment timeline mismatch')
                j = bisect.bisect_left(notes, q['start']-1e-7)
                k = bisect.bisect_left(notes, q['end']-1e-7)
                extra['previous_note_gap'] = q['start']-notes[j-1] if j else None
                extra['next_note_gap'] = notes[k]-q['end'] if k < len(notes) else None
                extra['notes_before_1s'] = j-bisect.bisect_left(notes, q['start']-1.)
                extra['notes_after_1s'] = bisect.bisect_right(notes, q['end']+1.)-k
                q.update(extra)
            row.update(big_note_count=big_notes, gogo_note_count=gogo_notes, scroll_valid=scroll_valid)


def select_rule(x, y, train, feature=None, base=None):
    """Small predetermined grids; maximize exact H, tie-break by absolute error.

    Every fold refits its timing baseline. Added-feature models use alternating
    coefficient/offset and rate/offset searches; no held-out targets participate.
    """
    z = np.zeros(len(y)) if feature is None else feature
    best = None
    def scan(rates, offsets, betas):
        nonlocal best
        for rate in rates:
            for beta in betas:
                zz = rate*x+beta*z
                pp = np.floor(zz[:,None]+offsets[None,:]+1e-7)
                ee = abs(pp[train]-y[train,None])
                exact = (ee<1e-6).sum(axis=0); maes = ee.mean(axis=0)
                for j in range(len(offsets)):
                    key = (-int(exact[j]),float(maes[j]),abs(float(beta)))
                    if best is None or key < best[0]:
                        best = (key, (float(rate),float(offsets[j]),float(beta)), pp[:,j].copy())
    if feature is None:
        scan(np.arange(16.5,17.201,.002), np.arange(0,1.001,.025), [0.])
    else:
        rate, offset, _ = base[1]
        best = (base[0], (rate,offset,0.), base[2].copy())
        for _ in range(2):
            scan([best[1][0]], np.arange(-.5,1.501,.05), np.arange(-2,2.001,.05))
            scan(np.arange(16.5,17.201,.005), np.arange(-.5,1.501,.025), [best[1][2]])
    return best


def fit(rows, out):
    a=arrays(rows); y=a['y']; f=a['factor']; x=a['d'].sum(axis=1)*f; tr=a['train']; te=a['test']
    # Same-song charts stay together; identical constant-BPM roll signatures
    # across songs also stay together, to reduce duplicate-pattern leakage.
    parent={r['id']:r['id'] for r in rows}
    def root(k):
        while parent[k]!=k:
            parent[k]=parent[parent[k]];k=parent[k]
        return k
    groups=collections.defaultdict(list)
    for r in rows:
        if abs(r['bpm_min']-r['bpm_max'])<1e-6:
            groups[signature(r,['level','bpm','timing'])].append(r['id'])
    for ids in groups.values():
        for sid in ids[1:]: parent[root(sid)]=root(ids[0])
    import hashlib
    fold=np.array([int(hashlib.sha256(('controls-v1/'+str(root(r['id']))).encode()).hexdigest()[:8],16)%4 for r in rows])
    # Old holdout remains reported for comparison. CV uses all rows with grouped
    # folds and is exploratory because this population has already been studied.
    masks=[tr]+[fold!=k for k in range(4)]
    validation=[te]+[fold==k for k in range(4)]
    bases=[select_rule(x,y,m) for m in masks]
    def summed(key, default=0.):
        return np.array([sum(q[key] if q[key] is not None else default for q in r['detailed_rolls']) for r in rows])
    features={
        'big_roll_duration':(a['d']*a['big']).sum(axis=1)*f,
        'big_roll_count':(a['big']*a['mask']).sum(axis=1)*f,
        'gogo_roll_duration':(a['d']*a['gogo']).sum(axis=1)*f,
        'balloon_hits':a['B']/100,
        'balloon_count':np.array([len(r['balloon_required']) for r in rows])/10,
        'balloon_duration':np.array([sum(r['balloon_durations']) for r in rows])/10,
        'note_count':a['N']/1000,
        'star_level':a['star']/10,
        'ura_mode':np.array([r['level']==5 for r in rows],dtype=float),
        'note_density':a['N']/np.maximum(1,a['active_seconds'])/10,
        'big_note_fraction':np.array([r['big_note_count']/r['N'] for r in rows]),
        'gogo_note_fraction':np.array([r['gogo_note_count']/r['N'] for r in rows]),
        'roll_count':a['m']*f,
        'roll_position':summed('start')/a['m']/100,
        'previous_note_gap':summed('previous_note_gap')*f,
        'next_note_gap':summed('next_note_gap')*f,
        'notes_before_roll':summed('notes_before_1s')/10,
        'notes_after_roll':summed('notes_after_1s')/10,
        'scroll_tail':np.array([sum(5/q['end_bpm']*(abs(q['scroll_end'])-1) for q in r['detailed_rolls']) for r in rows])*f,
        'header_bpm':x*(a['bpm_header']/180-1),
        'local_bpm':x*(a['roll_bpm_mean']/180-1),
        'global_bpm':x*(a['bpm_time_mean']/180-1),
    }
    if not all(r['scroll_valid'] for r in rows):
        raise ValueError('complex scroll requires complete-case handling')
    results={};preds={}
    def record(name, fits):
        pred=fits[0][2];cv=np.zeros(len(rows));fold_metrics=[]
        for k,fit0 in enumerate(fits[1:]):
            cv[validation[k+1]]=fit0[2][validation[k+1]]
            fold_metrics.append(metrics(a,fit0[2],validation[k+1]))
        results[name]=dict(params=fits[0][1],cv_params=[b[1] for b in fits[1:]],
            train=metrics(a,pred,tr),test=metrics(a,pred,te),grouped_cv=metrics(a,cv,np.ones(len(rows),dtype=bool)),
            cv_folds=fold_metrics,
            anchors=[dict(id=r['id'],H=r['H_target'],pred=int(pred[i]),cv_pred=int(cv[i])) for i,r in enumerate(rows) if (r['id'],r['level']) in ANCHORS])
        preds[name]=(pred,cv)
        print(json.dumps(dict(model=name,params=results[name]['params'],test_H=results[name]['test']['H'],cv_H=results[name]['grouped_cv']['H'],anchors=results[name]['anchors']),ensure_ascii=False),flush=True)
    record('timing_baseline',bases)
    for name,z in features.items():
        record(name,[select_rule(x,y,m,z,b) for m,b in zip(masks,bases)])
    # Intermediate rounding features use PREDICTED initial values from each
    # fold's training-only baseline, never the recorded initial or Goku target.
    for name in ['predicted_initial_surplus', 'predicted_tenjo_remainder']:
        fits=[]
        for m,b in zip(masks,bases):
            ih=10*np.ceil((1e6-100*(a['B']+b[2]))/(10*a['N'])-1e-9)
            if name=='predicted_initial_surplus':
                z=(a['N']*ih+100*(a['B']+b[2])-1e6)/(10*a['N'])
            else:
                z=np.mod(a['N']*ih,100)/100
            fits.append(select_rule(x,y,m,z,b))
        record(name,fits)
    # A mechanism comparison: use SCROLL in endpoint compensation, not in score.
    for name,xx in [
        ('tail_times_scroll', x+features['scroll_tail']),
        ('tail_divided_scroll',np.array([sum(q['duration']+5/q['end_bpm']/max(.01,abs(q['scroll_end'])) for q in r['detailed_rolls']) for r in rows])*f),
        ('tail_from_tja_slot',np.array([sum(q['duration']+q['step_end'] for q in r['detailed_rolls']) for r in rows])*f),
    ]:
        record(name,[select_rule(xx,y,m) for m in masks])
    save_json(out/'controlled_models.json',results)
    # Export individual predictions without duplicating the full TJA feature set.
    import csv
    with (out/'predictions.csv').open('w',encoding='utf-8-sig',newline='') as file:
        writer=csv.writer(file);writer.writerow(['model','id','level','title','split','cv_fold','H','prediction','cv_prediction','duration_evidence'])
        for name,(pred,cv) in preds.items():
            for i,r in enumerate(rows): writer.writerow([name,r['id'],r['level'],r['title'],r['split'],fold[i],int(y[i]),int(pred[i]),int(cv[i]),r['duration_evidence']])


def compact(r):
    fields = ['id', 'level', 'title', 'split', 'N', 'B', 'I', 'G', 'H_target',
              'star', 'm', 'raw_T', 'nominal_T', 'bpm_header', 'bpm_min', 'bpm_max',
              'chart_seconds', 'active_seconds', 'tja_offset', 'local_timing_status',
              'local_selected_version', 'tja_path', 'tja_sha256', 'duration_evidence',
              'big_note_count', 'gogo_note_count']
    return {k: r.get(k) for k in fields} | dict(rolls=[
        {k: q[k] for k in ['duration', 'start', 'end', 'type', 'gogo', 'start_bpm', 'end_bpm', 'measure',
                           'scroll_start','scroll_end','step_end','previous_note_gap','next_note_gap']}
        for q in r['detailed_rolls']])


def signature(r, controls):
    v = dict(level=r['level'], bpm=round(r['bpm_header'], 6),
             timing=tuple(round(q['duration'], 6) for q in r['detailed_rolls']),
             size=tuple(q['type'] for q in r['detailed_rolls']),
             gogo=tuple(q['gogo'] for q in r['detailed_rolls']),
             B=r['B'], N=r['N'], star=r['star'],
             start=tuple(round(q['start'], 6) for q in r['detailed_rolls']),
             offset=round(r['tja_offset'], 6), id=r['id'])
    return tuple(v[k] for k in controls)


def matched(rows, controls):
    groups = collections.defaultdict(list)
    for r in rows:
        groups[signature(r, controls)].append(r)
    nontrivial = [rs for rs in groups.values() if len(rs) > 1]
    conflicts = [rs for rs in nontrivial if len({r['H_target'] for r in rs}) > 1]
    return dict(controls=controls, groups=len(nontrivial), rows=sum(map(len, nontrivial)),
                conflicting_groups=len(conflicts), conflicting_rows=sum(map(len, conflicts)),
                unavoidable_errors=sum(len(rs)-max(collections.Counter(r['H_target'] for r in rs).values())
                                       for rs in conflicts),
                conflicts=[[compact(r) for r in rs] for rs in conflicts],
                matched=[[compact(r) for r in rs] for rs in nontrivial])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, default=Path('/var/tmp/taiko-goku-controls-20261123'))
    parser.add_argument('--fit', action='store_true')
    args = parser.parse_args(); out = args.output; out.mkdir(parents=True, exist_ok=True)
    source_hash = digest(DATA/'taiko_goku_onis.json')
    rows = load_local(out)
    primary = []
    for r in rows:
        confirmed = (r['id'], r['level']) in ANCHORS
        r['duration_evidence'] = 'user_confirmed_2026-11-23' if confirmed else 'local_record_consistent'
        if confirmed or r['local_timing_status'] == 'consistent':
            primary.append(r)
    enrich(primary)
    constant = [r for r in primary if abs(r['bpm_max']-r['bpm_min']) < 1e-6]
    simple = [r for r in constant if r['m'] == 1]
    no_balloon = [r for r in simple if r['B'] == 0]
    summary = dict(primary=len(primary), constant_bpm=len(constant), single_roll=len(simple),
                   single_roll_no_balloon=len(no_balloon),
                   user_confirmed=[compact(r) for r in primary if (r['id'], r['level']) in ANCHORS],
                   by_level=dict(collections.Counter(r['level'] for r in primary)))
    save_json(out/'cohorts.json', summary)
    save_json(out/'primary_features.json', primary)
    groups = {}
    base = ['level', 'bpm', 'timing']
    for name, controls in [
        ('timing', base), ('timing_size', base+['size']),
        ('timing_gogo', base+['gogo']), ('timing_size_gogo', base+['size', 'gogo']),
        ('timing_size_gogo_balloon', base+['size', 'gogo', 'B']),
        ('timing_size_gogo_balloon_notes', base+['size', 'gogo', 'B', 'N']),
        ('timing_size_gogo_balloon_notes_start', base+['size', 'gogo', 'B', 'N', 'start']),
        ('size_control', base+['gogo', 'B', 'N']),
        ('balloon_control', base+['gogo', 'size', 'N']),
        ('note_control', base+['gogo', 'size', 'B']),
        ('start_control', base+['gogo', 'size', 'B', 'N']),
        ('same_song_oni_ura', ['id', 'bpm', 'timing', 'size', 'gogo', 'B', 'start']),
    ]:
        pool = [r for r in constant if r['level'] in (4,5)] if name == 'same_song_oni_ura' else constant
        groups[name] = matched(pool, controls)
    save_json(out/'matched_groups.json', groups)
    save_json(out/'single_no_balloon_groups.json', matched(no_balloon, base+['size', 'gogo']))
    print(json.dumps(summary, ensure_ascii=False), flush=True)
    print(json.dumps({name:{k:v for k,v in g.items() if k not in ('conflicts','matched')} for name,g in groups.items()}, ensure_ascii=False), flush=True)
    if args.fit:
        fit(primary, out)
    if digest(DATA/'taiko_goku_onis.json') != source_hash:
        raise ValueError('canonical input changed during analysis')
    save_json(out/'manifest.json', dict(source=str(DATA/'taiko_goku_onis.json'), source_sha256=source_hash,
              script_sha256=digest(Path(__file__)),
              limitations=['Observational matched comparisons, not randomized interventions.',
                           'Four chart rows have user-confirmed roll conditions; other TJA data may contain errors.',
                           'Existing song holdout is exploratory, not pristine.',
                           'Selection never uses model residuals. No score or TJA files modified.']))


if __name__ == '__main__':
    main()
