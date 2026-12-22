#!/usr/bin/env python3
"""Local-authoritative Goku scoring research; run via memory/run_qa.sh.

Never changes score records or TJAs. Wiki agreement is not an eligibility gate.
Minimum timing repairs are inverse diagnostics, never fitted chart corrections.
"""
from __future__ import annotations
import argparse
import collections
import csv
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import sys

import numpy as np

from goku_formula_backtest import COURSES, digest, read_tja, summarize
from goku_bpm_backtest import PARSER, arrays, metrics, save_json, temporal_features

ROOT=Path('/home/sigaer/taiko/taiko-forum')
DATA=Path('/home/sigaer/taiko/songs')
TJAS=Path('/home/sigaer/git/ESE_autosync')
FACTORS={1:.4,2:.5,3:2/3,4:1,5:1}


def load_local(output):
    previous=Path('/var/tmp/taiko-goku-bpm-20261123')
    # These two files together contain ALL previously structurally valid yellow
    # charts; inclusion does not depend on either Wiki timing or model residuals.
    fs={}
    for name in ['eligible.json','excluded.json']:
        for r in json.loads((previous/name).read_text()):
            fs[r['id'],r['level']]=r
    merged=json.loads((DATA/'taiko_goku_onis.json').read_text())
    wiki={(r['id'],r['level']):r for r in json.loads((DATA/'song_score.json').read_text()) if r.get('id') is not None}
    # Local canonical targets can make formerly excluded charts structurally
    # eligible; extract their timeline instead of inheriting Wiki exclusions.
    older=json.loads(Path('/var/tmp/taiko-goku-formula-20261123/aligned.json').read_text())
    local={(r['id'],r['level']):r for r in merged if r.get('id') is not None}
    spec=importlib.util.spec_from_file_location('local_constraint_tja_parser',PARSER)
    parser=importlib.util.module_from_spec(spec);sys.modules[spec.name]=parser;spec.loader.exec_module(parser)
    extra_cache={};added=[]
    for r in older:
        key=r['id'],r['level'];raw=local.get(key)
        if not raw or key in fs or not r['m']:continue
        if (not r['branching'] and not r['warnings'] and not r['balloon_missing'] and r['balloon_breakable']
                and '9' not in r['balloon_types'] and '双打' not in str(r['title'])
                and raw['max_combo']>0 and raw['initial_points']>0 and raw['goku_score']>0
                and raw['max_combo']==r['notes_tja']
                and raw['tenjo_score']==raw['max_combo']*raw['initial_points']+100*r['B']):
            path=TJAS/r['tja_path']
            if path not in extra_cache:extra_cache[path]=temporal_features(parser,read_tja(path))
            row=dict(r,**extra_cache[path][COURSES[r['level']-1]])
            row['raw_T']=sum(q['duration'] for q in row['detailed_rolls'])
            row['nominal_T']=sum(q['duration']+5/q['end_bpm'] for q in row['detailed_rolls'])
            row['timing_status']='local_target_newly_eligible'
            fs[key]=row;added.append(key)
    rows=[];excluded=[];conflicts=[];hashes={};seen=set()
    for r in merged:
        if r.get('id') is None:
            continue
        key=r['id'],r['level']
        if key in seen:
            raise ValueError('duplicate local identity')
        seen.add(key)
        w=wiki.get(key)
        if w:
            changes={k:[r.get(k),w.get(k)] for k in ['initial_points','goku_score','max_combo','tenjo_score'] if r.get(k)!=w.get(k)}
            if changes:conflicts.append(dict(id=r['id'],level=r['level'],title=r['title'],changes=changes))
        old=fs.get(key)
        if not old:
            continue
        path=TJAS/old['tja_path']
        if path not in hashes:hashes[path]=digest(path)
        if hashes[path]!=old['tja_sha256']:
            raise ValueError('TJA changed since feature extraction: '+str(path))
        row=dict(old)
        row.update(I=r['initial_points'],G=r['goku_score'],N=r['max_combo'],
                   tenjo=r['tenjo_score'],local_roll_required=r.get('roll_required'),
                   local_balloon_hits=r.get('balloon_hits'),local_roll_total=r.get('roll_total_seconds'),
                   local_match_source=r.get('match_source'),local_selected_version=r.get('selected_version'))
        row['H_target']=(row['G']-row['N']*row['I'])/100-row['B']
        reference=row['local_roll_total']
        expected=row['nominal_T'] if row['local_match_source']=='donnote_api' else row['raw_T']
        row['local_timing_delta']=expected-reference if isinstance(reference,(int,float)) else None
        row['local_timing_status']=('missing' if row['local_timing_delta'] is None else
                                    'consistent' if abs(row['local_timing_delta'])<=.001 else 'mismatch')
        flags=[]
        if min(row['N'],row['I'],row['G'])<=0:flags.append('missing_target_or_zero_notes')
        if row['N']!=row['notes_tja']: flags.append('local_note_count_mismatch')
        if row['tenjo']!=row['N']*row['I']+100*row['B']:flags.append('local_tenjo_mismatch')
        if row['H_target']<0 or abs(row['H_target']-round(row['H_target']))>1e-6:flags.append('noninteger_yellow_budget')
        row['local_flags']=flags
        if flags:excluded.append(row)
        else:rows.append(row)
    selection=dict(local_source=str(DATA/'taiko_goku_onis.json'),local_rows=len(merged),
                   structural_yellow_candidates=len(fs),selected=len(rows),local_excluded=len(excluded),
                   locally_newly_eligible=len(added),
                   by_level=dict(collections.Counter(r['level'] for r in rows)),
                   by_split=dict(collections.Counter(r['split'] for r in rows)),
                   local_timing_status=dict(collections.Counter(r['local_timing_status'] for r in rows)),
                   wiki_conflicts=len(conflicts),timing_wiki_gate=False,
                   prior_timing_status=dict(collections.Counter(r['timing_status'] for r in rows)))
    save_json(output/'selection.json',selection);save_json(output/'local_source_conflicts.json',conflicts)
    save_json(output/'local_exclusions.json',[{k:r.get(k) for k in ['id','level','title','local_flags','I','N','G','tenjo','B']} for r in excluded])
    print(json.dumps(selection,ensure_ascii=False),flush=True)
    return rows


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--output',type=Path,default=Path('/var/tmp/taiko-goku-local-20261123'))
    args=parser.parse_args();out=args.output;out.mkdir(exist_ok=True,parents=True)
    before={name:digest(DATA/name) for name in ['taiko_goku_onis.json','song_score.json','song_data.json','song_id2tjapath.json']}
    rows=load_local(out);a=arrays(rows);tr=a['train'];te=a['test'];y=a['y'];f=a['factor'];mask=a['mask']
    x=a['d'].sum(axis=1)*f;allmask=np.ones(len(rows),dtype=bool)
    results={};predictions={};candidates=[]
    def add(name,p,params):
        predictions[name]=p
        results[name]=dict(params=params,train=metrics(a,p,tr),test=metrics(a,p,te),all=metrics(a,p,allmask),
                           test_by_level={level:metrics(a,p,te&np.array([r['level']==level for r in rows])) for level in range(1,6)})
    def best_grid(name,bases,rates,offsets):
        best=None
        for label,xx in bases:
            for rate in rates:
                for offset in offsets:
                    p=np.floor(rate*xx+offset+1e-7);e=abs(p[tr]-y[tr]);key=(-int((e<1e-6).sum()),float(e.mean()))
                    if best is None or key<best[0]:best=(key,p,dict(timing=label,rate=float(rate),offset=float(offset)))
        add(name,best[1],best[2]);return best
    add('previous',np.floor(16.885*x+.25+1e-7),dict(rate=16.885,offset=.25))
    base=best_grid('local_refit',[('end_bpm_nominal',x)],np.arange(16.5,17.201,.002),np.arange(0,1.001,.025))
    print('local fit',json.dumps(base[2]),flush=True)
    # Quantize event endpoints to frames FIRST, then subtract times and estimate
    # the total count. This differs from per-roll time rounding and hit-clock grids.
    offset=np.array([r['tja_offset'] for r in rows])[:,None]
    bases=[]
    for hz in [30,60,120,240,1000]:
        for phase in [0,.25,.5,.75]:
            for anchor,shift in [('chart',0),('audio_plus',offset),('audio_minus',-offset)]:
                quantized=(np.floor((a['end']+5/a['eb']+shift)*hz+phase+1e-7)-np.floor((a['start']+shift)*hz+phase+1e-7))/hz
                xx=(quantized*mask).sum(axis=1)*f
                bases.append((f'{hz}Hz_phase{phase}_{anchor}',xx))
    best_grid('endpoint_frame_quantization',bases,np.arange(16.6,17.201,.01),[0,.25,.5,.75])
    # Pure scoring pipeline hypotheses: combine balloons BEFORE or AFTER rounding,
    # normalize complete estimated score by initial-point rounding, use float32.
    pbase=base[2];rate=pbase['rate'];c=pbase['offset'];h=base[1]
    z=rate*x+c
    continuous_i=10*np.ceil((1e6-100*(a['B']+rate*x))/(10*a['N'])-1e-9)
    ideal_i=(1e6-100*(a['B']+rate*x))/a['N']
    for mode,q in [('float32',np.asarray(rate,dtype=np.float32)*x.astype(np.float32)+np.float32(c)),
                   ('normalize_extras_by_initial',continuous_i/ideal_i*(a['B']+rate*x)-a['B']+c),
                   ('normalize_roll_by_initial',continuous_i/ideal_i*(rate*x)+c)]:
        add(mode,np.floor(q+1e-7),dict(rate=rate,offset=c))
    # Fit the raw duration + endpoint correction coefficient jointly. Unlike a
    # curve-specific repair this remains ONE rule fitted only on training songs.
    raw=a['t'].sum(axis=1)*f;tail=x-raw
    bases=[('tail_'+str(k),raw+k*tail) for k in np.arange(.7,1.301,.025)]
    best_grid('joint_tail_fit',bases,np.arange(16.6,17.201,.01),[0,.25,.5,.75])
    # Quantify exactly how much timing adjustment the selected H would require.
    # These intervals are inverse diagnostics and must never be called prediction.
    corrections=[];N=a['N'];B=a['B'];I=a['I'];G=a['G']
    ih=10*np.ceil((1e6-100*(B+h))/(10*N)-1e-9);gh=N*ih+100*(B+h)
    dt=[];abs_hits=[]
    for j,r in enumerate(rows):
        lo=(y[j]-c)/(rate*f[j]);hi=(y[j]+1-c)/(rate*f[j]);d=x[j]/f[j]
        change=lo-d if d<lo else (hi-d if d>=hi else 0.)
        dt.append(change);abs_hits.append(abs(h[j]-y[j]))
        steps=[abs(change)/(5/b) for b in r['roll_end_bpms']]
        corrections.append({k:r[k] for k in ['id','level','title','split','N','B','I','G','raw_T','nominal_T','m','timing_status','tja_path']} |
            dict(H=int(y[j]),H_pred=int(h[j]),H_error=int(h[j]-y[j]),I_pred=int(ih[j]),G_pred=int(gh[j]),
                 I_error=int(ih[j]-I[j]),G_error=int(gh[j]-G[j]),
                 required_duration_lower=float(lo),required_duration_upper_exclusive=float(hi),
                 minimum_timing_adjustment_ms=round(change*1000,6),
                 smallest_fraction_of_one_48th_note=round(min(steps),6)))
    dt=np.array(dt);error=h-y
    # Initial-value constraints alone often allow many H values. Count possible
    # integer H, not target accuracy, to quantify this identifiability limitation.
    hlow=np.maximum(0,np.ceil((1e6-N*I-100*B)/100-1e-8))
    hhigh=np.ceil((1e6-N*(I-10)-100*B)/100-1e-8)-1
    widths=hhigh-hlow+1
    stable=[]
    for rate0 in [16,16.5,16.7,16.862,16.885,17,17.5,18]:
        hp=np.floor(rate0*x+c+1e-7)
        stable.append(dict(rate=rate0,**metrics(a,hp,te)))
    summary=dict(selected_parameters=pbase,
                 minimum_timing_repair_counts={str(ms):int((abs(dt[te])<=ms/1000+1e-9).sum()) for ms in [0,1,5,10,16.666667,33.333333,60,100]},
                 initial_constraint_integer_H_width=dict(median=float(np.median(widths)),p95=float(np.quantile(widths,.95)),min=float(widths.min()),max=float(widths.max())),
                 initial_constraint_violations=int(((y<hlow)|(y>hhigh)).sum()),
                 rate_sensitivity=stable,
                 worst_I=sorted([r for r in corrections if r['I_error']],key=lambda r:abs(r['G_error']),reverse=True)[:20],
                 worst_timing=sorted(corrections,key=lambda r:abs(r['minimum_timing_adjustment_ms']),reverse=True)[:20])
    # A data-defined cleaner subset: no balloons, one roll, constant roll BPM.
    simple=np.array([r['B']==0 and r['m']==1 and not r['roll_internal_bpm_change'] for r in rows])
    summary['single_roll_no_balloon']=dict(n=int(simple.sum()),test=metrics(a,h,te&simple),all=metrics(a,h,simple))
    groups=collections.defaultdict(list)
    for r in rows:
        signature=(r['level'],tuple((round(q['duration'],6),round(q['start_bpm'],4),round(q['end_bpm'],4)) for q in r['detailed_rolls']))
        groups[signature].append(r)
    counterexamples=[]
    for rs in groups.values():
        if len({r['H_target'] for r in rs})<2:continue
        counterexamples.append([{k:r[k] for k in ['id','level','title','N','B','I','G','H_target','bpm_header','bpm_time_mean','raw_T','nominal_T','m','split']} |
            dict(roll_events=[{k:q[k] for k in ['duration','start_bpm','end_bpm','gogo','type','start']} for q in r['detailed_rolls']]) for r in rs])
    summary['identical_roll_timing_conflicts']=counterexamples
    # Preserve the user's earlier request to skip inconsistent durations in the
    # MAIN validation. The all-chart results above remain a robustness diagnostic.
    consistent=np.array([r['local_timing_status']=='consistent' for r in rows])
    train_clean=tr&consistent;test_clean=te&consistent
    best_clean=None
    for rr in np.arange(16.5,17.201,.002):
        for cc in np.arange(0,1.001,.025):
            pp=np.floor(rr*x+cc+1e-7);ee=abs(pp[train_clean]-y[train_clean])
            kk=(-int((ee<1e-6).sum()),float(ee.mean()))
            if best_clean is None or kk<best_clean[0]:best_clean=(kk,pp,dict(rate=float(rr),offset=float(cc)))
    summary['primary_local_consistent']=dict(n=int(consistent.sum()),train_n=int(train_clean.sum()),test_n=int(test_clean.sum()),
          previous=metrics(a,predictions['previous'],test_clean),refit_params=best_clean[2],refit_train=metrics(a,best_clean[1],train_clean),
          refit_test=metrics(a,best_clean[1],test_clean),full_population_diagnostic=metrics(a,best_clean[1],te))
    save_json(out/'models.json',results);save_json(out/'constraints.json',summary)
    with (out/'timing_diagnostics.csv').open('w',newline='',encoding='utf-8-sig') as file:
        w=csv.DictWriter(file,fieldnames=list(corrections[0]));w.writeheader();w.writerows(corrections)
    for name,fp in before.items():
        if digest(DATA/name)!=fp:raise ValueError('local input changed during run')
    save_json(out/'manifest.json',dict(local_inputs=before,script_sha256=digest(Path(__file__)),
              feature_source_hashes={name:digest(Path('/var/tmp/taiko-goku-bpm-20261123')/name) for name in ['eligible.json','excluded.json']},
              warnings=['Exploratory old song holdout, not pristine confirmation.','models.json includes inconsistent durations as a full-population diagnostic; constraints.json.primary_local_consistent is the main validation.','Minimum duration repairs use recorded H, not independent predictions.','No records or charts have been modified.']))
    print(json.dumps({name:dict(params=r['params'],train=r['train'],test=r['test']) for name,r in results.items()},ensure_ascii=False))
    print(json.dumps({k:v for k,v in summary.items() if k not in ['worst_I','worst_timing','rate_sensitivity']},ensure_ascii=False))


if __name__=='__main__':main()
