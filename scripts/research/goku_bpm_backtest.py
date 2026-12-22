#!/usr/bin/env python3
"""Read-only second-pass Goku research. Invoke with scripts/memory/run_qa.sh.

Timing eligibility uses independently published durations, never model errors.
Wiki HTML is read from the existing daily-task cache; production files are inputs.
"""
from __future__ import annotations
import argparse
import collections
import csv
import hashlib
import html
import importlib.util
import json
import math
from pathlib import Path
import re
import sys
import unicodedata
from urllib.parse import unquote

import numpy as np

from goku_formula_backtest import COURSES, digest, read_tja, summarize

ROOT = Path('/home/sigaer/taiko/taiko-forum')
DATA = Path('/home/sigaer/taiko/songs')
TJAS = Path('/home/sigaer/git/ESE_autosync')
CACHE = Path('/home/sigaer/taiko/output/wiki_score_page_cache')
PARSER = Path('/home/sigaer/taiko-bot/packages/sakura-taiko-core/core/parser/tja.py')
FACTOR = {1: .4, 2: .5, 3: 2/3, 4: 1., 5: 1.}


def normalize(s):
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', s))


def wiki_index(extra_cache=None):
    """Read only explicit totals/single-roll durations, no inference from H/rps."""
    aliases = {}
    for path in sorted(CACHE.glob('*.txt')):
        for line in path.read_text().splitlines():
            if not line.lstrip().startswith('|'):
                continue
            match = re.search(r'\[\[(.*?)>収録曲/おに/(.*?)\]\]', line)
            if match:
                aliases[normalize(match[2])] = normalize(match[1].replace("''", ''))
    index = {}
    paths = sorted(CACHE.glob('*.page.html'))
    if extra_cache is not None:
        paths += sorted(extra_cache.glob('*.page.html'))
    for path in paths:
        raw = path.read_text()
        link = re.search(r'<meta property="og:url" content="(.*?)"', raw)
        if not link:
            continue
        url = html.unescape(unquote(link[1]))
        if '/収録曲/おに/' not in url:
            continue
        name = normalize(url.split('/収録曲/おに/', 1)[1])
        matches = re.findall(r'<li[^>]*>(連打秒数目安.*?)</li>', raw, re.S)
        if len(matches) != 1:
            continue
        text = html.unescape(re.sub(r'<[^>]+>', '', matches[0]))
        total = re.search(r'合計(?:約)?\s*(\d+(?:\.\d+)?)秒', text)
        seconds = re.findall(r'(\d+(?:\.\d+)?)秒', text)
        if total:
            value, kind = float(total[1]), 'explicit_total'
        elif len(seconds) == 1 and not re.search(r'[×x*]|普通|玄人|達人', text):
            value, kind = float(seconds[0]), 'single_roll'
        else:
            continue
        entry = dict(T_wiki=value, timing_text=text, timing_kind=kind,
                     timing_url=url, timing_cache=str(path), timing_sha256=digest(path))
        for key in {name, aliases.get(name, name)}:
            index[key] = entry
    return index


def temporal_features(parser, text):
    """Reproduce parser timeline and add BPM/duration features at each roll."""
    lines = text.replace('\ufeff', '').splitlines()
    header = parser._find_global_bpm(lines)
    output = {}
    for block in parser._split_courses(lines):
        key = parser._COURSE_KEY.get(block.name, block.name)
        if key in output:
            continue
        _, paths = parser._expand_branches(block.chart_lines)
        bpm, ratio, now, gogo = header, 1., 0., False
        active = None
        rolls, spans, note_times, note_bpms = [], [], [], []
        def advance(seconds, beats):
            nonlocal now
            if seconds <= 0:
                return
            spans.append((seconds, bpm))
            if active is not None:
                active['segments'].append((seconds, bpm))
                active['beats'] += beats
            now += seconds
        for mi, measure in enumerate(parser._build_measures(paths['M']), 1):
            slots = sum(len(c.text) for c in measure.components if isinstance(c, parser._NoteChunk))
            this_ratio = ratio
            for c in measure.components:
                if isinstance(c, parser._NoteChunk) and c.text:
                    break
                if isinstance(c, parser._Command) and c.name == 'MEASURE':
                    this_ratio = parser._parse_measure_ratio(c.arg, ratio)
            beat_slot = 4*this_ratio/slots if slots else 0
            measure_bpm = None
            for c in measure.components:
                if isinstance(c, parser._Command):
                    if c.name == 'BPMCHANGE':
                        bpm = parser._parse_float(c.arg, bpm)
                    elif c.name == 'MEASURE':
                        ratio = parser._parse_measure_ratio(c.arg, ratio)
                    elif c.name == 'DELAY':
                        advance(max(0., parser._parse_float(c.arg, 0)), 0)
                    elif c.name == 'GOGOSTART':
                        gogo = True
                    elif c.name == 'GOGOEND':
                        gogo = False
                    continue
                if measure_bpm is None:
                    measure_bpm = bpm
                for ch in c.text:
                    if ch in '1234':
                        note_times.append(now)
                        note_bpms.append(bpm)
                    if ch in '5679' and active is None:
                        active = dict(start=now, type=ch, start_bpm=bpm,
                                      measure_bpm=measure_bpm, measure=mi, gogo=gogo,
                                      beats=0., segments=[])
                    elif ch == '8' and active is not None:
                        active.update(end=now, end_bpm=bpm, duration=now-active['start'])
                        if active['type'] in '56':
                            rolls.append(active)
                        active = None
                    advance(beat_slot*60/bpm, beat_slot)
            if not slots:
                advance(this_ratio*240/bpm, 4*this_ratio)
        duration = sum(s[0] for s in spans)
        by_bpm = collections.defaultdict(float)
        for t, b in spans:
            by_bpm[b] += t
        total_roll = sum(r['duration'] for r in rolls)
        rsegments = [s for r in rolls for s in r['segments']]
        output[key] = dict(
            detailed_rolls=rolls, chart_seconds=duration,
            bpm_time_mean=sum(t*b for t, b in spans)/duration if duration else header,
            bpm_time_harmonic=duration/sum(t/b for t, b in spans) if duration else header,
            bpm_mode=max(by_bpm, key=by_bpm.get) if by_bpm else header,
            bpm_note_mean=float(np.mean(note_bpms)) if note_bpms else header,
            bpm_min=min(by_bpm) if by_bpm else header,
            bpm_max=max(by_bpm) if by_bpm else header,
            roll_bpm_mean=sum(t*b for t,b in rsegments)/total_roll if total_roll else header,
            roll_bpm_harmonic=total_roll/sum(t/b for t,b in rsegments) if total_roll else header,
            roll_internal_bpm_change=any(len({b for t,b in r['segments']})>1 for r in rolls),
            active_seconds=note_times[-1]-note_times[0] if len(note_times)>1 else 0.,
        )
    return output


def collect(args):
    """Bounded independent duration audit; sample selection does not use residuals."""
    import concurrent.futures
    import requests
    from urllib.parse import quote
    extra=args.output/'wiki_cache';extra.mkdir(exist_ok=True)
    known=wiki_index()
    paths={}
    for path in sorted(CACHE.glob('*.txt')):
        for line in path.read_text().splitlines():
            if not line.lstrip().startswith('|'):
                continue
            m=re.search(r'\[\[(.*?)>(収録曲/おに/.*?)\]\]',line)
            if m:
                paths[normalize(m[1].replace("''",''))]=m[2]
    raw=json.loads((args.input/'aligned.json').read_text())
    pool=[r for r in raw if r['source']=='wiki' and r['clean'] and r['tenjo_consistent'] and r['m']
          and normalize(r['title']) not in known]
    pool.sort(key=lambda r:hashlib.sha256(('duration-audit-v2/'+str(r['id'])+'/'+str(r['level'])).encode()).hexdigest())
    selected=pool[:240]
    plan=[]
    for r in selected:
        page=paths.get(normalize(r['title']),'収録曲/おに/'+r['title'])
        plan.append(dict(id=r['id'],level=r['level'],title=r['title'],page=page,
                         url='https://wikiwiki.jp/taiko-fumen/'+quote(page,safe='/')))
    save_json(args.output/'collection_plan.json',plan)
    def fetch(r):
        p=extra/(hashlib.md5(r['page'].encode()).hexdigest()+'.page.html')
        if p.exists():
            return dict(id=r['id'],level=r['level'],status='cached')
        try:
            response=requests.get(r['url'],timeout=(5,15),headers={'User-Agent':'Taiko-score-research/1.0'},stream=True)
            if response.status_code in (403,429):
                response.close()
                return dict(id=r['id'],level=r['level'],status='rate_limited')
            response.raise_for_status()
            chunks=[]; size=0
            for chunk in response.iter_content(65536):
                size+=len(chunk)
                if size>2_000_000:
                    raise ValueError('page exceeds 2MB bound')
                chunks.append(chunk)
            response.close()
            p.write_bytes(b''.join(chunks))
            return dict(id=r['id'],level=r['level'],status='ok',bytes=size)
        except Exception as e:
            return dict(id=r['id'],level=r['level'],status=type(e).__name__)
    output=[]
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
        # Submit at most two at once so a rate-limit response stops further traffic.
        for start in range(0,len(plan),2):
            batch=list(executor.map(fetch,plan[start:start+2]))
            output.extend(batch)
            if any(r['status']=='rate_limited' for r in batch):
                break
            if len(output)%30==0:
                print('duration pages',len(output),dict(collections.Counter(r['status'] for r in output)),flush=True)
    save_json(args.output/'collection_result.json',output)


def extract(args):
    wiki = wiki_index(args.output/'wiki_cache')
    spec = importlib.util.spec_from_file_location('bpm_research_parser', PARSER)
    parser = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = parser
    spec.loader.exec_module(parser)
    rows = json.loads((args.input/'aligned.json').read_text())
    main = [r for r in rows if r['clean'] and r['tenjo_consistent'] and r['m'] and
            (r['source']=='wiki' or r['match_source']=='donnote_api')]
    parsed, eligible, exclusions = {}, [], []
    for r in main:
        p = TJAS/r['tja_path']
        if p not in parsed:
            parsed[p] = temporal_features(parser, read_tja(p))
        f = parsed[p][COURSES[r['level']-1]]
        r.update(f)
        r['raw_T'] = sum(q['duration'] for q in r['detailed_rolls'])
        r['nominal_T'] = sum(q['duration']+5/q['end_bpm'] for q in r['detailed_rolls'])
        if abs(r['raw_T']-r['T']) > .0001:
            raise ValueError(f"timeline differs from established parser: {r['id']}/{r['level']}")
        r['timing_status'] = 'missing_reference'
        if r['source']=='wiki':
            ref = wiki.get(normalize(r['title']))
            if ref:
                r.update(ref)
                r['timing_delta'] = r['raw_T']-ref['T_wiki']
                # Wiki publishes three decimals. 1ms tolerance is frozen before fit.
                r['timing_status'] = ('consistent' if abs(r['timing_delta'])<=.001 else 'mismatch')
                if ref['timing_kind']=='single_roll' and r['m']!=1:
                    r['timing_status'] = 'ambiguous_single_roll'
        elif r['source_roll_total'] is not None:
            r['timing_delta'] = r['nominal_T']-r['source_roll_total']
            r['timing_status'] = ('consistent' if abs(r['timing_delta'])<=.001 else 'mismatch')
        (eligible if r['timing_status']=='consistent' else exclusions).append(r)
    for name, contents in [('eligible',eligible),('excluded',exclusions)]:
        (args.output/(name+'.json')).write_text(json.dumps(contents,ensure_ascii=False)+'\n')
    info = dict(wiki_references=len(wiki), eligible=len(eligible), excluded=len(exclusions),
                by_source=dict(collections.Counter(r['source'] for r in eligible)),
                by_level=dict(collections.Counter(r['level'] for r in eligible)),
                by_split=dict(collections.Counter(r['split'] for r in eligible)),
                excluded_reasons=dict(collections.Counter(r['source']+':'+r['timing_status'] for r in exclusions)),
                parser_sha256=digest(PARSER), input_sha256=digest(args.input/'aligned.json'))
    (args.output/'selection.json').write_text(json.dumps(info,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(info,ensure_ascii=False))


def arrays(rows):
    n, m = len(rows), max(r['m'] for r in rows)
    a = {k:np.zeros((n,m)) for k in ['t','start','end','sb','eb','mb','gogo','big','beats','mask']}
    for i,r in enumerate(rows):
        for j,q in enumerate(r['detailed_rolls']):
            for k,v in [('t',q['duration']),('start',q['start']),('end',q['end']),
                        ('sb',q['start_bpm']),('eb',q['end_bpm']),('mb',q['measure_bpm']),
                        ('gogo',q['gogo']),('big',q['type']=='6'),('beats',q['beats']),('mask',1)]:
                a[k][i,j]=v
    for k in ['sb','eb','mb']:
        a[k][a[k]==0]=1
    a['factor']=np.array([FACTOR[r['level']] for r in rows])
    a['y']=np.array([r['H_target'] for r in rows])
    a['train']=np.array([r['split']=='train' for r in rows])
    a['test']=~a['train']
    a['group']=np.array([int(hashlib.sha256(str(r['id']).encode()).hexdigest()[8:16],16)%4 for r in rows])
    a['N']=np.array([r['N'] for r in rows])
    a['B']=np.array([r['B'] for r in rows])
    a['I']=np.array([r['I'] for r in rows])
    a['G']=np.array([r['G'] for r in rows])
    for k in ['bpm_header','bpm_time_mean','bpm_time_harmonic','bpm_mode','bpm_note_mean',
              'roll_bpm_mean','roll_bpm_harmonic','N','B','m','star','chart_seconds','active_seconds']:
        a[k]=np.array([float(r[k] or 0) for r in rows])
    a['d']=(a['t']+5/a['eb'])*a['mask']
    return a


def metrics(a, pred, mask, continuous=None):
    h=pred[mask]
    budget=(pred if continuous is None else continuous)[mask]
    ip=10*np.ceil((1e6-100*(a['B'][mask]+budget))/(10*a['N'][mask])-1e-9)
    gp=a['N'][mask]*ip+100*(a['B'][mask]+h)
    return dict(H=summarize((h-a['y'][mask]).tolist()), I=summarize((ip-a['I'][mask]).tolist()),
                G=summarize((gp-a['G'][mask]).tolist()), below_million=int((gp<1e6).sum()))


def save_json(path, value):
    path.write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n')


def fit(args):
    rows=json.loads((args.output/'eligible.json').read_text())
    a=arrays(rows)
    train=a['train']; y=a['y']; factor=a['factor']; mask=a['mask']
    results={}; predictions={}; continuous_values={}
    def add(name,pred,params=None,continuous=None):
        predictions[name]=pred
        continuous_values[name]=continuous
        results[name]=dict(params=params or {},
                           train=metrics(a,pred,train,continuous),
                           test=metrics(a,pred,a['test'],continuous))
    def search(name,bases,rates,offsets,mode='total'):
        # Rank candidates ONLY on training songs.
        best=None
        for label,x in bases:
            for rate in rates:
                for offset in offsets:
                    z=x*rate+offset
                    if mode=='total':
                        p=np.floor(z+1e-7)
                    elif mode=='perroll':
                        p=np.sum(np.floor(z+1e-7)*mask,axis=1)
                    err=abs(p[train]-y[train])
                    key=(-int((err<1e-6).sum()),float(err.mean()))
                    if best is None or key<best[0]:
                        best=(key,p,dict(timing=label,rate=float(rate),offset=float(offset)),z)
        add(name,best[1],best[2])
        return best
    nominal=a['d'].sum(axis=1)*factor
    add('previous',np.floor(16.885*nominal+.25+1e-5),dict(rate=16.885,offset=.25))
    for rate in [50/3,16.875,16.9,17,16.920079999994086]:
        add('fixed_'+str(rate),np.floor(rate*nominal+.5+1e-7),dict(rate=rate,offset=.5))
    coarse=np.arange(16.4,17.401,.01)
    fine=np.arange(16.7,17.101,.001)
    offsets=np.arange(0,1.001,.025)
    best=search('refit_total',[('end_bpm_nominal',nominal)],fine,offsets)
    rate,offset=best[2]['rate'],best[2]['offset']
    add('initial_uses_continuous',best[1],best[2],rate*nominal+offset)
    add('initial_uses_continuous_no_offset',best[1],best[2],rate*nominal)
    for bpmkey in ['sb','mb']:
        x=((a['t']+5/a[bpmkey])*mask).sum(axis=1)*factor
        search('restore_'+bpmkey,[('nominal_'+bpmkey,x)],coarse,np.arange(0,1.001,.05))
    x=(a['t'].sum(axis=1)+5*a['m']/a['bpm_header'])*factor
    search('restore_header',[('header_bpm',x)],coarse,np.arange(0,1.001,.05))
    search('raw_time',[('raw',a['t'].sum(axis=1)*factor)],np.arange(16.5,18.501,.01),offsets)
    search('per_roll',[('nominal_per_roll',a['d']*factor[:,None])],coarse,offsets,mode='perroll')
    # Frame/millisecond rounding BEFORE speed and total rounding; no target times.
    quant=[]
    for hz in [30,60,120,240,1000]:
        for how,fn in [('floor',np.floor),('round',np.round),('ceil',np.ceil)]:
            for timing,t in [('raw',a['t']),('nominal',a['d'])]:
                x=(fn(t*hz+1e-8)/hz*mask).sum(axis=1)*factor
                quant.append((f'{timing}_{how}_{hz}hz',x))
    search('quantized_time',quant,coarse,np.arange(0,1.001,.1))
    # Uniformly spaced hits on a song clock instead of rounding each duration.
    best_grid=None
    for kind in ['raw','nominal']:
        for rate0 in np.arange(16.6,17.201,.01):
            for phase in np.arange(0,1,.05):
                start=a['start']
                end=a['end']+(5/a['eb'] if kind=='nominal' else 0)
                p=((np.floor(end*rate0*factor[:,None]+phase+1e-7)-
                    np.floor(start*rate0*factor[:,None]+phase+1e-7))*mask).sum(axis=1)
                err=abs(p[train]-y[train]); key=(-int((err<1e-6).sum()),float(err.mean()))
                if best_grid is None or key<best_grid[0]:
                    best_grid=(key,p,dict(timing=kind,rate=float(rate0),phase=float(phase)))
    add('song_clock_grid',best_grid[1],best_grid[2])
    # Nested song-grouped CV on train estimates value of BPM independently of old test.
    base=np.column_stack([nominal,np.ones(len(rows))])
    feature_sets={'linear_timing':[],'timing_roll_count':['roll_count'],
                  'local_bpm':['roll_bpm_mean'], 'header_bpm':['bpm_header'],
                  'global_bpm':['bpm_time_mean'], 'mode_bpm':['bpm_mode'],
                  'local_and_global':['roll_bpm_mean','bpm_time_mean'],
                  'local_bpm_curve':['roll_bpm_mean','local_squared','local_inverse'],
                  'bpm_roll_count':['roll_bpm_mean','bpm_time_mean','roll_count'],
                  'chart_factors':['roll_count','N','B','star','gogo','big'],
                  'all_factors':['roll_count','N','B','star','gogo','big','roll_bpm_mean','bpm_time_mean']}
    feature_values={k:nominal*(a[k]/180-1) for k in
                    ['roll_bpm_mean','bpm_header','bpm_time_mean','bpm_mode']}
    feature_values.update(roll_count=a['m']*factor,N=a['N']/1000,B=a['B']/100,star=a['star']/10,
                          gogo=(a['d']*a['gogo']).sum(axis=1)*factor,
                          big=(a['d']*a['big']).sum(axis=1)*factor,
                          local_squared=nominal*(a['roll_bpm_mean']/180-1)**2,
                          local_inverse=nominal*(180/a['roll_bpm_mean']-1))
    for name,features in feature_sets.items():
        x=np.column_stack([base,*[feature_values[k] for k in features]])
        # Fit expected integer H then round. No true I/G/N-derived H among inputs.
        coef=np.linalg.lstsq(x[train],y[train],rcond=None)[0]
        p=np.floor(x@coef+.5+1e-7)
        cv=np.zeros(len(rows))
        for fold in range(4):
            fit_mask=train & (a['group']!=fold); val_mask=train & (a['group']==fold)
            cc=np.linalg.lstsq(x[fit_mask],y[fit_mask],rcond=None)[0]
            cv[val_mask]=np.floor(x[val_mask]@cc+.5+1e-7)
        add(name,p,dict(features=['nominal_time','intercept',*features],coefficients=coef.tolist()))
        results[name]['train_cv']=metrics(a,cv,train)
    for name in list(results):
        results[name]['test_by_source']={s:metrics(a,predictions[name],a['test'] & np.array([r['source']==s for r in rows]),continuous_values[name]) for s in ['wiki','stream']}
    save_json(args.output/'models.json',results)
    fields=['model','id','level','title','source','split','N','B','raw_T','nominal_T','timing_delta','H','H_pred','I','I_pred','G','G_pred','bpm_header','roll_bpm_mean','bpm_time_mean']
    with (args.output/'predictions.csv').open('w',newline='',encoding='utf-8-sig') as f:
        w=csv.DictWriter(f,fieldnames=fields);w.writeheader()
        for name,p in predictions.items():
            z=continuous_values[name]
            for j,r in enumerate(rows):
                i=10*math.ceil((1e6-100*(r['B']+(p[j] if z is None else z[j])))/(10*r['N'])-1e-9)
                d={k:r[k] for k in fields if k in r}
                d.update(model=name,H=r['H_target'],H_pred=int(p[j]),I_pred=i,G_pred=int(r['N']*i+100*(r['B']+p[j])))
                w.writerow(d)
    for name,r in results.items():
        print(json.dumps(dict(model=name,params=r['params'],train=r['train']['H'],cv=r.get('train_cv',{}).get('H'),test=r['test']),ensure_ascii=False))


def boundary(args):
    rows=json.loads((args.output/'eligible.json').read_text())
    a=arrays(rows); y=a['y']; tr=a['train']; te=a['test']; f=a['factor']
    models=json.loads((args.output/'models.json').read_text())
    rate=models['refit_total']['params']['rate']; offset=models['refit_total']['params']['offset']
    d=a['d'].sum(axis=1); x=d*f
    h=np.floor(rate*x+offset+1e-7)
    ip=10*np.ceil((1e6-100*(a['B']+h))/(10*a['N'])-1e-9)
    gp=a['N']*ip+100*(a['B']+h)
    output=dict(by_level={}, boundary_cases=[],worst_H=[])
    for level in range(1,6):
        match=np.array([r['level']==level for r in rows]); train=tr&match; test=te&match
        best=None
        for rr in np.arange(16.5,17.201,.002):
            for oo in np.arange(0,1.001,.025):
                p=np.floor(rr*x+oo+1e-7);err=abs(p[train]-y[train])
                key=(-int((err<1e-6).sum()),float(err.mean()))
                if best is None or key<best[0]:
                    best=(key,p,dict(rate=float(rr),offset=float(oo)))
        output['by_level'][level]=dict(shared=metrics(a,h,test),independent_params=best[2],independent_test=metrics(a,best[1],test),regressions={})
        for feature in ['none','roll_bpm_mean','bpm_time_mean','bpm_header']:
            xx=np.column_stack([x,np.ones(len(x))]+([] if feature=='none' else [x*(a[feature]/180-1)]))
            coef=np.linalg.lstsq(xx[train],y[train],rcond=None)[0]
            pred=np.floor(xx@coef+.5+1e-7);cv=np.zeros(len(x))
            for fold in range(4):
                tt=train&(a['group']!=fold);vv=train&(a['group']==fold)
                c=np.linalg.lstsq(xx[tt],y[tt],rcond=None)[0]
                cv[vv]=np.floor(xx[vv]@c+.5+1e-7)
            output['by_level'][level]['regressions'][feature]=dict(coefficients=coef.tolist(),cv=metrics(a,cv,train),test=metrics(a,pred,test))
    # Explicit alternative: calculating initial from fractional roll budget then
    # clamping H up to the minimum that actually reaches one million.
    out_init=[]
    for rr in [rate,16.875,16.9,16.92008,17]:
        for oo in [0,.25,.5]:
            for order in ['ceil10','round1_ceil10','floor1_ceil10']:
                per_note=(1e6-100*(a['B']+rr*x+oo))/a['N']
                if order=='round1_ceil10': per_note=np.floor(per_note+.5)
                elif order=='floor1_ceil10': per_note=np.floor(per_note+1e-7)
                ii=10*np.ceil(per_note/10-1e-9)
                hh=np.maximum(h,np.ceil((1e6-a['N']*ii-100*a['B'])/100-1e-7))
                gg=a['N']*ii+100*(a['B']+hh)
                out_init.append(dict(rate=rr,offset=oo,order=order,
                                     train_I=summarize((ii[tr]-a['I'][tr]).tolist()),
                                     test_I=summarize((ii[te]-a['I'][te]).tolist()),
                                     test_G=summarize((gg[te]-a['G'][te]).tolist())))
    out_init.sort(key=lambda r:(-r['train_I']['exact'],r['train_I']['mae']))
    output['initial_order_top10']=out_init[:10]
    cases=[]
    for j,r in enumerate(rows):
        case={k:r.get(k) for k in ['id','level','title','source','split','N','B','I','G','raw_T','nominal_T','timing_delta','T_wiki','timing_url','bpm_header','roll_bpm_mean','bpm_time_mean','m']}
        case.update(H=r['H_target'],H_pred=int(h[j]),I_pred=int(ip[j]),G_pred=int(gp[j]),H_error=int(h[j]-y[j]),I_error=int(ip[j]-r['I']),G_error=int(gp[j]-r['G']))
        cases.append(case)
    output['boundary_cases']=sorted([r for r in cases if r['I_error']],key=lambda r:abs(r['G_error']),reverse=True)
    output['worst_H']=sorted(cases,key=lambda r:abs(r['H_error']),reverse=True)[:20]
    output['within1']=int((abs(h-y)<=1).sum())
    output['test_within1']=int((abs(h[te]-y[te])<=1).sum())
    output['test_within100']=int((abs(gp[te]-a['G'][te])<=100).sum())
    output['all']=metrics(a,h,np.ones(len(rows),dtype=bool))
    output['test_I_ambiguous_with_1_hit']=int((
        np.ceil((1e6-100*(a['B'][te]+h[te]-1))/(10*a['N'][te])-1e-9)!=
        np.ceil((1e6-100*(a['B'][te]+h[te]+1))/(10*a['N'][te])-1e-9)).sum())
    # Identical timing/BPM signatures with different target counts show the
    # limitations of any deterministic model using only those inputs.
    signatures=collections.defaultdict(list)
    for r in rows:
        signature=(r['level'],tuple((round(q['duration'],5),round(q['start_bpm'],3),round(q['end_bpm'],3)) for q in r['detailed_rolls']))
        signatures[signature].append(r)
    conflicts=[]
    for rs in signatures.values():
        if len({r['H_target'] for r in rs})>1:
            conflicts.append([{k:r[k] for k in ['id','level','title','H_target','N','B','m','raw_T','bpm_header']} for r in rs])
    output['identical_local_timing_conflicts']=conflicts
    save_json(args.output/'boundary.json',output)
    with (args.output/'selected_predictions.csv').open('w',newline='',encoding='utf-8-sig') as file:
        w=csv.DictWriter(file,fieldnames=list(cases[0]));w.writeheader();w.writerows(cases)
    print(json.dumps(dict(by_level={k:{'shared':v['shared'],'independent':v['independent_test'],'params':v['independent_params']} for k,v in output['by_level'].items()},all=output['all'],within1=output['within1'],test_within1=output['test_within1'],boundary_test=[r for r in output['boundary_cases'] if r['split']=='test'],initial=out_init[:3],conflicts=len(conflicts)),ensure_ascii=False))


def version(args):
    """Post-hoc diagnostic after noticing recent-song residuals; not a new test."""
    rows=json.loads((args.output/'eligible.json').read_text());a=arrays(rows)
    minor=[]
    for r in rows:
        m=re.search(r'AC16[.．](\d+)',str(r['selected_version']))
        minor.append(int(m[1]) if m else -1)
    minor=np.array(minor);f=a['factor'];tr=a['train'];te=a['test'];y=a['y']
    p=json.loads((args.output/'models.json').read_text())['refit_total']['params']
    rate,offset=p['rate'],p['offset'];t=a['t'].sum(axis=1);tail=(5/a['eb']*a['mask']).sum(axis=1)
    base=np.floor(rate*f*(t+tail)+offset+1e-7)
    raw=np.floor(rate*f*t+offset+1e-7)
    cohorts={}
    for v in sorted(set(minor)):
        match=minor==v
        cohorts[str(v)]=dict(n=int(match.sum()),corrected=metrics(a,base,match),raw=metrics(a,raw,match),
                             signed_corrected=float(np.mean(base[match]-y[match])))
    candidates=[]
    for cutoff in [3,4,5,6,7]:
        new=minor>=cutoff
        for c in [-2,-1,-.5,0,.25,.5,.75,1,1.25,1.5,2]:
            pred=np.floor(rate*f*(t+np.where(new,c,1)*tail)+offset+1e-7)
            err=abs(pred[tr]-y[tr])
            candidates.append(((-int((err<1e-6).sum()),float(err.mean())),dict(cutoff=cutoff,tail_coefficient=c),pred))
    candidates.sort(key=lambda z:z[0]);_,params,pred=candidates[0]
    # CV selects cutoff/c only within each training fold, with global rate frozen
    # from previous training. This is a diagnostic, not fully nested end-to-end CV.
    cv=np.zeros(len(rows));fold_params=[]
    for fold in range(4):
        fit=tr&(a['group']!=fold);val=tr&(a['group']==fold)
        best=min(candidates,key=lambda z:(-int((abs(z[2][fit]-y[fit])<1e-6).sum()),float(abs(z[2][fit]-y[fit]).mean())))
        cv[val]=best[2][val];fold_params.append(best[1])
    changes=[]
    for j,r in enumerate(rows):
        if pred[j]!=base[j]:
            changes.append({k:r[k] for k in ['id','level','title','source','split','selected_version','N','B','I','G','raw_T','nominal_T','H_target']} | dict(previous=int(base[j]),version_pred=int(pred[j])))
    result=dict(posthoc=True,cohorts=cohorts,best=params,train=metrics(a,pred,tr),test=metrics(a,pred,te),
                conditional_train_cv=metrics(a,cv,tr),fold_params=fold_params,
                new_test=metrics(a,pred,te&(minor>=params['cutoff'])),
                new_test_previous=metrics(a,base,te&(minor>=params['cutoff'])),changes=changes)
    save_json(args.output/'version_diagnostic.json',result)
    print(json.dumps({k:v for k,v in result.items() if k not in ['changes','cohorts']},ensure_ascii=False))
    print(json.dumps(cohorts,ensure_ascii=False))


def report(args):
    import shutil
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    rows=json.loads((args.output/'eligible.json').read_text())
    excluded=json.loads((args.output/'excluded.json').read_text())
    models=json.loads((args.output/'models.json').read_text())
    boundary_data=json.loads((args.output/'boundary.json').read_text())
    selection=json.loads((args.output/'selection.json').read_text())
    destination=ROOT/'docs/research/goku-bpm-20261123'
    destination.mkdir(parents=True,exist_ok=True)
    for name in ['selection.json','models.json','boundary.json','version_diagnostic.json','selected_predictions.csv']:
        shutil.copyfile(args.output/name,destination/name)
    fields=['id','level','title','source','split','timing_status','raw_T','nominal_T','T_wiki','source_roll_total','timing_delta','timing_kind','timing_url']
    with (destination/'timing_checks.csv').open('w',newline='',encoding='utf-8-sig') as file:
        w=csv.DictWriter(file,fieldnames=fields);w.writeheader()
        w.writerows({k:r.get(k) for k in fields} for r in rows+excluded)
    # Three previously reported large errors: audit only, excluded from model
    # selection/validation counts because we looked them up after inspecting error.
    references={858:(2.449,"https://wikiwiki.jp/taiko-fumen/収録曲/おに/UFO Swingin'"),
                1164:(8.581,'https://wikiwiki.jp/taiko-fumen/収録曲/おに/アンチェイン・ガール！'),
                22:(1.676,'https://wikiwiki.jp/taiko-fumen/収録曲/おに/愛想笑い')}
    audit=[];params=models['refit_total']['params']
    for r in json.loads((args.input/'aligned.json').read_text()):
        if r['source']!='wiki' or r['level']!=4 or r['id'] not in references:
            continue
        t,url=references[r['id']]
        assert r['clean'] and r['tenjo_consistent'] and abs(r['T']-t)<.001
        d=r['T']+sum(5/b for b in r['roll_end_bpms'])
        h=math.floor(params['rate']*d+params['offset']+1e-5)
        i=10*math.ceil((1e6-100*(r['B']+h))/(10*r['N'])-1e-9)
        g=r['N']*i+100*(r['B']+h)
        audit.append({k:r[k] for k in ['id','title','N','B','I','G','T','m','H_target']} |
                     dict(T_wiki=t,timing_url=url,nominal_T=d,H_pred=h,I_pred=i,G_pred=g,G_error=g-r['G']))
    save_json(destination/'prior_outlier_audit.json',audit)
    compact=[]
    for r in rows:
        q={k:v for k,v in r.items() if k!='detailed_rolls'}
        q['detailed_rolls']=[{k:v for k,v in rr.items() if k!='segments'} for rr in r['detailed_rolls']]
        compact.append(q)
    (destination/'features.json').write_text(json.dumps(compact,ensure_ascii=False,separators=(',',':'))+'\n')
    manifest=dict(script_sha256=digest(Path(__file__)),parser_sha256=digest(PARSER),
                  input_sha256=digest(args.input/'aligned.json'),
                  reference_pages={r['timing_cache']:r['timing_sha256'] for r in rows if r.get('timing_cache')},
                  selection_sha256=digest(destination/'selection.json'),
                  limitations=['Wiki reference cache availability is not a representative random sample.',
                               'Online duration sample stopped after rate limits; 102 Wiki charts verified.',
                               'Old song-group test split has been inspected before; exploratory holdout.',
                               'Total-duration agreement does not prove every roll endpoint agrees.',
                               'Version diagnostic and prior outlier audit are post-hoc.'])
    save_json(destination/'manifest.json',manifest)
    selected=['previous','raw_time','refit_total','per_roll','song_clock_grid','quantized_time']
    names=['Previous','Raw duration','BPM tail correction','Per-roll rounding','Song clock grid','Time quantization']
    fig,axes=plt.subplots(1,2,figsize=(12,4.5),layout='constrained')
    values=[models[k]['test']['H']['exact']/models[k]['test']['H']['n']*100 for k in selected]
    axes[0].barh(names,values,color=['#8497a0','#8497a0','#007f78','#8497a0','#8497a0','#8497a0'])
    axes[0].invert_yaxis();axes[0].set_xlim(0,100);axes[0].set_xlabel('Exact yellow-count prediction (%)')
    axes[0].set_title('317 duration-consistent held-out charts')
    for i,v in enumerate(values):axes[0].text(v+1,i,f'{v:.1f}%',va='center')
    a=arrays(rows);p=models['refit_total']['params']
    hp=np.floor(p['rate']*a['factor']*a['d'].sum(axis=1)+p['offset']+1e-7)
    for source,color in [('stream','#007f78'),('wiki','#d77829')]:
        m=a['test'] & np.array([r['source']==source for r in rows])
        axes[1].scatter(a['roll_bpm_mean'][m],hp[m]-a['y'][m],s=20,alpha=.55,color=color,label=source)
    axes[1].axhline(0,color='#333333',lw=.8);axes[1].set_xlabel('Roll time-weighted BPM')
    axes[1].set_ylabel('Predicted minus recorded yellow hits');axes[1].legend()
    axes[1].set_title('Residuals after local BPM timing correction')
    fig.savefig(destination/'backtest.png',dpi=160);plt.close(fig)
    text='''极分数线 / 初值：BPM 与时间一致性复查（2026-11-23）

结论
局部 BPM 确实对黄条计时有帮助：将通常少掉的 1/12 拍换算成 5/BPM 秒，
用于拟合的黄条长度比直接使用 Wiki 可击打时长更合适。
但加入局部 BPM、全曲按时间加权 BPM、主 BPM 作为额外秒速系数，没有稳定改善。
目前仍是经验近似，不能声称已经找出官方通用公式。

样本与验证
从上轮 3,161 张有黄条、物量与全良天井分数一致的谱面中进行时长核对。
Wiki：读取曲目详情页明确公布的总秒数；仅一条黄条时允许读取单条秒数。
不从“要求打数÷公布秒速”反推时长，避免以目标值构造输入。
Donnote：使用既有 API 缓存的 roll_total_seconds，对照加回尾部 1/12 拍后的 TJA 总时长。
这两种来源时间口径不同，分别检查。两者允许的总时长误差均固定为 <= 0.001 秒。
最后通过 1,709 张：简单 480，普通 501，困难 626，鬼 84，里 18。
其中 Donnote 1,607 张、Wiki 102 张。排除时长不符 382 张，缺明确参考时长 1,070 张。
同一曲目的不同难度不跨训练/验证：训练 1,392，留出 317（其中鬼/里仅 25）。
Wiki 在线补充抽样因限流中止，使用成功取得的页面及既有缓存。不是具有代表性的随机样本。
保留上轮已经看过的留出集，故这里是探索性回测；新增 BPM 特征另做训练集四折按歌曲交叉验证。
缺失/不一致的时长未进入拟合或指标，也没有因为某曲预测误差大就排除它。
仍排除分歧、解析警告、不可击破气球、くすだま、双打以及天井分数不一致等上轮特殊组。

候选式（由训练集选择参数，按可击破气球假设）
N = 普通音符总数；B = 所有气球要求打数之和。
t_j = TJA 黄条 j 实际持续秒数；b_j = 黄条终点 BPM。
a = 0.4 / 0.5 / 2/3 / 1 / 1，依次对应简单、普通、困难、鬼、里。
D = Σ(t_j + 5/b_j)
H_hat = floor(16.862 * a * D + 0.425)
I_hat = 10 * ceil((1,000,000 - 100*(B + H_hat)) / (10*N))
G_hat = N*I_hat + 100*(B + H_hat)
程序中仅加极小浮点容差，不把 16.862 / 0.425 的小数位视为已证明的游戏常数。
对于没有黄条的谱面 H=0，上轮无黄条 352 张均已吻合，未混入本轮有黄条准确率。

同一留出集上的比较（分子为黄条打数完全一致张数）
旧模型 16.885 D + 0.25：225/317 = 70.98%。
重新拟合的尾部修正模型：227/317 = 71.61%。
直接按原始黄条总秒数拟合：169/317 = 53.31%。
逐条黄条分别取整：98/317 = 30.91%。
以全曲固定时钟网格计算打点：119/317 = 37.54%。
量化时间候选的训练集最优是毫秒四舍五入：229/317 = 72.24%；仅多两张，不能据此认定实机使用毫秒量化。
尾部修正使用起点小节 BPM 为 228/317；终点为 227/317；全曲头部 BPM 为 213/317。
起点/终点只差一张，当前样本不足以判定普适端点规则。

BPM 是否是额外的秒速倍率
使用相同线性回归/取整方法作成对比较，四折训练集外预测：
只用修正时间：978/1392；加局部 BPM：976/1392；加全曲时间加权 BPM：974/1392；
加主 BPM：978/1392；局部 BPM 二次项与倒数项：979/1392。
因此未得到稳定增益。按难度单独拟合也没有一致改善，详情见 boundary.json。
这里证明的是已测试候选没有解释力提升，不是数学上排除所有可能的 BPM 非线性公式。

为何 Wiki 显示的要求秒速不同
Wiki 显示 R=H/T，其中 T=Σt_j。
若内部近似按 D=T+Σ5/b_j 计，则鬼/里 R 约等于：
16.862 + 16.862*Σ(5/b_j)/T + (0.425-小数部分)/T。
每条黄条的尾部、短黄条数量和整打取整，都会改变“显示秒速”；无需先假设每首曲子的基础秒速不同。
例：桂月（里）T=13.033333 秒，D=14.4 秒，H_hat=243，实际 H=243。
Wiki 显示约 18.64 打/秒，仍可由同一约 16.86 系数解释。

当前精度及边界
留出 317 张：初值 313 张完全一致（98.74%），余下 4 张均相差 10 分。
黄条打数 314 张相差 <=1 打（99.05%）；极线 312 张相差 <=100 分（98.42%）。
极线完全一致 227 张，平均绝对误差 77.92 分，最大误差 5,440 分。
全部 1,709 张初值 1,690 张一致；黄条打数 1,219 张一致；这包含训练数据，不能冒充验证结果。
简单/普通/困难的留出初值分别为 83/83、89/89、118/120；鬼/里合并 23/25。
必须特别注意：综合 98.74% 主要由较低难度样本支撑，不应直接说鬼/里也达到 98.74%。
因 ΔG=N*ΔI+100*ΔH，初值相差 10 分在物量较大的谱面上会放大成几千分。
连续预算先算初值、初值先取整数再取整到 10、以及最低百万钳制等候选均未稳定改善。
已有 21 张留出谱面处在“黄条预算相差一打，就可能改变初值”的敏感边界上。

尚未解释的留出样本（时长均一致，预测 - 记录）
テトリス / 困难：H 28 vs 27，I 1800 vs 1810，G 1000000 vs 1005440，差 -5440。
Taiko Drum Monster / 困难：H 109 vs 108，I 2460 vs 2470，G 1000000 vs 1003900，差 -3900。
ププッとフムッとかいけつダンス / 鬼：H 28 vs 33，I 2600 vs 2590，G 差 +3320。
コドモオトナヒーロー / 鬼：H 123 vs 120，I 2780 vs 2790，G 差 -3240。
上述前两张正是 ±1 打误差触发初值跳变；后两张还存在未解释的黄条预算差。

对上轮大误差曲目的追加核对
UFO Swingin'、アンチェイン・ガール！、愛想笑い：Wiki 总秒数与 TJA 均相差不足 1ms。
新式仍分别相差 +7460、+7150、+5900 分。两份资料一致并不证明实机时长正确，仍不能排除 TJA 错误。
这三张是看过误差后追加核对的审计样本，单独列在 prior_outlier_audit.json，不并入主回测样本数。
部分新版本记录出现尾部修正偏高；尝试按 selected_version 分段并未改善训练选择，未采用版本特判。
selected_version 是抓取到的配点表版本，不保证是歌曲首次推出版本，不能据此认定官方更改过公式。

参考及限制
https://wikiwiki.jp/taiko-fumen/作品/新AC/極スコア/おに
该页说明常见尾部少 1/12 拍，也指出有不缩短尾部的例外；中途变 BPM 的实机黄条可能按起点小节 BPM 定长度。
本次总时长一致，只能排除总量级的时间偏差，不能保证每一条黄条的端点或实机内部字段一致。
https://wikiwiki.jp/taiko-fumen/収録曲/おに/UFO%20Swingin'
https://wikiwiki.jp/taiko-fumen/収録曲/おに/アンチェイン・ガール！
https://wikiwiki.jp/taiko-fumen/収録曲/おに/愛想笑い
所有预测只用谱面特征和训练集参数；验证目标初值/极线不作为预测输入。
仍需取得更多独立实机记录或谱面内部长度字段，才能区分隐藏取整、个别曲目的配点设定、以及资料误差。

复现
脚本 scripts/research/goku_bpm_backtest.py，输入为上轮 aligned.json。
依次通过 bash scripts/memory/run_qa.sh /usr/bin/python3 调用 --stage extract、fit、boundary、version、report。
collect 为可选在线核查，遇 403/429 停止；无需为重现现有结果重复请求网站。
features.json 保存本轮紧凑特征及已核对参考来源；timing_checks.csv 包含全部入选/跳过记录。
models.json 保存各候选训练/验证指标；selected_predictions.csv 为主候选逐曲预测。
没有修改生产分数线、业务数据、页面、版本或部署。
'''
    (destination/'report.txt').write_text(text)
    for path in destination.iterdir():
        if path.is_file():path.chmod(0o644)
    print(json.dumps(dict(destination=str(destination),selected=len(rows),audits=audit),ensure_ascii=False))


def main():
    p=argparse.ArgumentParser()
    p.add_argument('--input',type=Path,default=Path('/var/tmp/taiko-goku-formula-20261123'))
    p.add_argument('--output',type=Path,default=Path('/var/tmp/taiko-goku-bpm-20261123'))
    p.add_argument('--stage',choices=['collect','extract','fit','boundary','version','report'],required=True)
    a=p.parse_args();a.output.mkdir(parents=True,exist_ok=True)
    globals()[a.stage](a)


if __name__=='__main__':
    main()
