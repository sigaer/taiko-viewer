#!/usr/bin/env python3
"""Read-only AC16 scoring research; run through scripts/memory/run_qa.sh.

Production catalogs are inputs only. Outputs and reproducibility fingerprints
go to --output. TJA SCOREINIT/SCOREDIFF headers are deliberately never features.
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

COURSES = ['easy', 'normal', 'hard', 'oni', 'ura']


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(65536), b''):
            h.update(chunk)
    return h.hexdigest()


def read_tja(path):
    raw = path.read_bytes()
    for encoding in ('utf-8-sig', 'cp932'):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            pass
    raise ValueError('unsupported encoding')


def extract_features(parser, text):
    parsed = parser.parse_tja_roll_metadata(text)
    lines = text.replace('\ufeff', '').splitlines()
    global_bpm = parser._find_global_bpm(lines)
    result = {}
    for block in parser._split_courses(lines):
        key = parser._COURSE_KEY.get(block.name, block.name)
        if key in result:
            continue
        branching, paths = parser._expand_branches(block.chart_lines)
        notes, end_bpms, start_bpms = 0, [], []
        balloon_bpms = []
        bpm = global_bpm
        open_type = None
        for measure in parser._build_measures(paths['M']):
            for comp in measure.components:
                if isinstance(comp, parser._Command):
                    if comp.name == 'BPMCHANGE':
                        bpm = parser._parse_float(comp.arg, bpm)
                    continue
                for ch in comp.text:
                    notes += ch in '1234'
                    if ch in '5679' and open_type is None:
                        open_type = ch
                        if ch in '56':
                            start_bpms.append(bpm)
                    elif ch == '8' and open_type is not None:
                        (end_bpms if open_type in '56' else balloon_bpms).append(bpm)
                        open_type = None
        entry = parsed.get(key, {})
        rolls = entry.get('rolls', [])
        balloons = entry.get('balloon_events', [])
        durations = [r['duration'] for r in rolls]
        required = [b['required_hits'] for b in balloons]
        warnings = list(entry.get('warnings', []))
        if entry.get('balloon_warning'):
            warnings.append(entry['balloon_warning'])
        if len(end_bpms) != len(durations):
            warnings.append('roll event count mismatch')
        result[key] = dict(
            notes_tja=notes, branching=branching, warnings=warnings,
            roll_durations=durations, roll_end_bpms=end_bpms,
            roll_start_bpms=start_bpms, bpm_header=global_bpm,
            balloon_durations=[b['duration'] for b in balloons],
            balloon_required=required, balloon_end_bpms=balloon_bpms,
            balloon_hits=sum(v for v in required if v is not None),
            balloon_missing=any(v is None for v in required),
            balloon_breakable=all(b['theoretical_breakable'] is True for b in balloons),
            balloon_types=[b['type'] for b in balloons],
            roll_starts=[r['start'] for r in rolls], roll_ends=[r['end'] for r in rolls],
            tja_offset=next((parser._parse_float(line.split(':',1)[1],0) for line in lines if line.upper().startswith('OFFSET:')),0),
        )
    return result


def build_dataset(args):
    spec = importlib.util.spec_from_file_location('research_tja_parser', args.parser)
    parser = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = parser
    spec.loader.exec_module(parser)
    songs = json.loads((args.data / 'song_data.json').read_text())
    songs = {s['id']: s for s in songs if s.get('nijiiro_id')}
    mapping = json.loads((args.data / 'song_id2tjapath.json').read_text())
    # Keep fresh Wiki targets separate from the historical merged cache.
    sources = [('wiki', 'song_score.json'), ('stream', 'taiko_goku_all_levels_stream.json')]
    cache, records, exclusions = {}, [], collections.Counter()
    for source, name in sources:
        for raw in json.loads((args.data / name).read_text()):
            sid, level = raw.get('id'), raw.get('level')
            if sid not in songs or level not in range(1, 6):
                exclusions[source + ':no_nijiiro_id'] += 1
                continue
            path = args.tja_root / mapping.get(str(sid), '__missing__')
            if not path.is_file():
                exclusions[source + ':no_tja'] += 1
                continue
            if path not in cache:
                try:
                    cache[path] = (extract_features(parser, read_tja(path)), digest(path))
                except Exception as exc:
                    cache[path] = ({}, type(exc).__name__)
            features = cache[path][0].get(COURSES[level - 1])
            if features is None:
                exclusions[source + ':no_course'] += 1
                continue
            r = dict(features, source=source, id=sid, level=level,
                     title=raw.get('title'), match_source=raw.get('match_source'),
                     tja_path=str(path.relative_to(args.tja_root)), tja_sha256=cache[path][1],
                     N=raw.get('max_combo') or 0, I=raw.get('initial_points') or 0,
                     G=raw.get('goku_score') or 0, tenjo=raw.get('tenjo_score') or 0,
                     roll_required=raw.get('roll_required'),
                     star=raw.get('star') or songs[sid].get('level_'+str(level)),
                     source_roll_total=raw.get('roll_total_seconds'),
                     selected_version=raw.get('selected_version'))
            r['T'] = sum(r['roll_durations'])
            r['m'] = len(r['roll_durations'])
            r['B'] = r['balloon_hits']
            r['H_observed'] = (r['G'] - r['N'] * r['I']) / 100 - r['B']
            r['quality_reasons'] = []
            for condition, reason in [
                (r['N'] <= 0 or r['I'] <= 0 or r['G'] <= 0, 'missing_target'),
                (r['N'] != r['notes_tja'], 'note_count_mismatch'),
                (r['branching'], 'branching'),
                (bool(r['warnings']), 'parser_warning'),
                (r['balloon_missing'], 'balloon_missing'),
                (not r['balloon_breakable'], 'unbreakable_balloon'),
                ('9' in r['balloon_types'], 'kusudama'),
                ('双打' in str(r['title']), 'double_chart'),
            ]:
                if condition:
                    r['quality_reasons'].append(reason)
            r['clean'] = not r['quality_reasons']
            # Song-grouped, deterministic development/validation split.
            r['split'] = 'test' if int(hashlib.sha256(str(sid).encode()).hexdigest()[:8], 16) % 5 == 0 else 'train'
            records.append(r)
    manifest = dict(inputs={str(args.data / n): digest(args.data / n) for n in
                           ['song_data.json', 'song_id2tjapath.json', *[x[1] for x in sources]]},
                    parser_sha256=digest(args.parser), tja_files=len(cache), exclusions=dict(exclusions))
    (args.output / 'dataset.json').write_text(json.dumps(records, ensure_ascii=False, indent=2) + '\n')
    (args.output / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(dict(records=len(records), clean=dict(collections.Counter(r['source'] for r in records if r['clean'])), exclusions=dict(exclusions)), ensure_ascii=False))


def ceil10(value):
    return 10 * math.ceil(value / 10 - 1e-9)


def summarize(errors):
    errors = sorted(abs(x) for x in errors)
    if not errors:
        return dict(n=0)
    return dict(n=len(errors), exact=sum(e < 1e-6 for e in errors),
                mae=round(sum(errors) / len(errors), 5), median=errors[len(errors)//2],
                p95=errors[min(len(errors)-1, int(len(errors)*.95))], maximum=errors[-1])


def explore(args):
    rows = json.loads((args.output / 'dataset.json').read_text())
    out = {}
    for source in ('wiki', 'stream'):
        clean = [r for r in rows if r['source'] == source and r['clean']]
        stats = {}
        for group, select in [('precision', lambda r: not r['m'] and not r['B']),
                              ('balloon_only', lambda r: not r['m'] and r['B'] > 0),
                              ('yellow', lambda r: r['m'] > 0)]:
            group_rows = [r for r in clean if select(r)]
            stats[group] = dict(n=len(group_rows),
                minimum_initial=summarize([ceil10((1e6-100*r['B'])/r['N'])-r['I'] for r in group_rows]),
                score_identity=summarize([r['N']*r['I']+100*r['B']-r['G'] for r in group_rows]),
                initial_from_observed_H=summarize([ceil10((1e6-100*(r['B']+r['H_observed']))/r['N'])-r['I'] for r in group_rows]))
        out[source] = stats
    (args.output / 'baseline.json').write_text(json.dumps(out, ensure_ascii=False, indent=2)+'\n')
    print(json.dumps(out, ensure_ascii=False))
    for source in ('wiki','stream'):
        print(source, 'quality', dict(collections.Counter(x for r in rows if r['source']==source for x in r['quality_reasons'])))


def fit(args):
    import numpy as np
    rows = json.loads((args.output / 'dataset.json').read_text())
    # A consistency check on the *input initial value*, not on the hypothesis:
    # reject mismatched version/balloon metadata before fitting yellow counts.
    for r in rows:
        r['tenjo_consistent'] = r['tenjo'] == r['N']*r['I']+100*r['B']
        r['H_target'] = (r['G']-r['tenjo']) / 100
    wiki = [r for r in rows if r['source']=='wiki' and r['clean'] and r['m'] and r['tenjo_consistent']]
    train = [r for r in wiki if r['split']=='train']
    test = [r for r in wiki if r['split']=='test']
    print('wiki yellow consistent',len(wiki),'train',len(train),'test',len(test))
    print('inconsistent', [(r['title'], r['level'],r['I'],r['N'],r['tenjo'],r['N']*r['I']+100*r['B'],r['selected_version']) for r in rows if r['source']=='wiki' and r['clean'] and not r['tenjo_consistent']][:25])
    def pred(r, rate, bpm_shift, time_shift, mode):
        values = [max(0,t+bpm_shift*60/bpm+time_shift)*rate for t,bpm in zip(r['roll_durations'],r['roll_end_bpms'])]
        rounding = {'floor': lambda x:math.floor(x+1e-5), 'ceil':lambda x:math.ceil(x-1e-5), 'round':lambda x:math.floor(x+.5+1e-5)}
        kind, scope = mode.split('_')
        return sum(rounding[kind](v) for v in values) if scope=='each' else rounding[kind](sum(values))
    models = []
    # Fixed physical candidates; grid tuning uses train songs only.
    rates = [15,16,16.5,50/3,17,17.5,18,20]
    for rate in rates:
        for bpm_shift in [0,-1/12,1/12]:
            for time_shift in [0,-1/60,1/60,1/30]:
                for mode in ['floor_total','ceil_total','round_total','floor_each','ceil_each','round_each']:
                    errors = [pred(r,rate,bpm_shift,time_shift,mode)-r['H_target'] for r in train]
                    models.append(dict(rate=rate,bpm_shift=bpm_shift,time_shift=time_shift,mode=mode,train=summarize(errors)))
    models.sort(key=lambda m:(-m['train']['exact'],m['train']['mae']))
    for model in models[:20]:
        for split, data in [('test',test),('all',wiki)]:
            model[split] = summarize([pred(r,model['rate'],model['bpm_shift'],model['time_shift'],model['mode'])-r['H_target'] for r in data])
    print('top physical models',json.dumps(models[:12]))
    # Continuous least-squares, fitted once on train; yellow count is the target,
    # and never used as a predictor of itself or of the initial-value model.
    names = ['T','roll_count','sum_60_over_end_bpm','intercept']
    def X(rs):
        return np.array([[r['T'],r['m'],sum(60/b for b in r['roll_end_bpms']),1] for r in rs])
    yt=np.array([r['H_target'] for r in train])
    regression=[]
    for cols in [[0],[0,1],[0,1,2],[0,1,2,3]]:
        coef=np.linalg.lstsq(X(train)[:,cols],yt,rcond=None)[0]
        regression.append(dict(features=[names[c] for c in cols],coefficients=coef.tolist(),
                               train=summarize((np.rint(X(train)[:,cols]@coef)-yt).tolist()),
                               test=summarize((np.rint(X(test)[:,cols]@coef)-np.array([r['H_target'] for r in test])).tolist())))
    print('regression',json.dumps(regression))
    out=dict(split='sha256(song_id) modulo 5: 0 test, others train',wiki_yellow=len(wiki),physical_models=models[:20],regression=regression)
    (args.output/'models.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n')
    (args.output/'aligned.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2)+'\n')


def refine(args):
    import numpy as np
    rows=json.loads((args.output/'aligned.json').read_text())
    wiki=[r for r in rows if r['source']=='wiki' and r['clean'] and r['m'] and r['tenjo_consistent']]
    train=[r for r in wiki if r['split']=='train']
    test=[r for r in wiki if r['split']=='test']
    def arrays(rs):
        width=max(r['m'] for r in rs)
        t=np.zeros((len(rs),width)); b=t.copy(); valid=t.copy()
        for i,r in enumerate(rs):
            t[i,:r['m']]=r['roll_durations']; b[i,:r['m']]=[60/v for v in r['roll_end_bpms']]; valid[i,:r['m']]=1
        return t,b,valid,np.array([r['H_target'] for r in rs])
    t,b,valid,y=arrays(train)
    tt,bt,vt,yt=arrays(test)
    candidates=[]
    for rate in np.arange(16.5,17.501,.005):
        for shift in [0,1/12,1/16,1/24,1/8]:
            raw=rate*(t+shift*b)
            for offset in [0,.25,.5,.75,1]:
                for mode in ['each','total']:
                    pred=(np.floor(raw+offset+1e-5)*valid).sum(axis=1) if mode=='each' else np.floor(raw.sum(axis=1)+offset+1e-5)
                    err=abs(pred-y)
                    candidates.append((int((err<1e-6).sum()),float(err.mean()),float(rate),shift,offset,mode))
    candidates.sort(key=lambda m:(-m[0],m[1]))
    top=[]
    for exact,mae,rate,shift,offset,mode in candidates[:15]:
        raw=rate*(tt+shift*bt)
        pred=(np.floor(raw+offset+1e-5)*vt).sum(axis=1) if mode=='each' else np.floor(raw.sum(axis=1)+offset+1e-5)
        top.append(dict(rate=rate,bpm_shift=shift,offset=offset,mode=mode,train=dict(n=len(train),exact=exact,mae=mae),test=summarize((pred-yt).tolist())))
    print('refined',json.dumps(top))
    (args.output/'refined.json').write_text(json.dumps(top,indent=2)+'\n')


def evaluate(args):
    rows=json.loads((args.output/'aligned.json').read_text())
    # Only the raw Donnote rows are a secondary dataset; the Wiki rows copied
    # into the stream cache are not counted as new evidence.
    main=[r for r in rows if r['source']=='wiki' and r['clean'] and r['tenjo_consistent']]
    secondary=[r for r in rows if r['source']=='stream' and r['match_source']=='donnote_api' and r['clean'] and r['tenjo_consistent']]
    def nominal(r):
        return r['T']+sum(5/b for b in r['roll_end_bpms'])
    definitions={
        '17_raw_floor':lambda r:math.floor(17*r['T']+1e-5),
        '17_raw_round':lambda r:math.floor(17*r['T']+.5+1e-5),
        '17_nominal_floor':lambda r:math.floor(17*nominal(r)+1e-5),
        '17_nominal_round_each':lambda r:sum(math.floor(17*(t+5/b)+.5+1e-5) for t,b in zip(r['roll_durations'],r['roll_end_bpms'])),
        'fit_16.9_nominal_plus_.25':lambda r:math.floor(16.9*nominal(r)+.25+1e-5),
        'emulator_16.92008_nominal_floor':lambda r:math.floor(16.92008*nominal(r)+1e-5),
        'emulator_16.92008_raw_floor':lambda r:math.floor(16.92008*r['T']+1e-5),
    }
    results={}
    predictions=[]
    for name,fn in definitions.items():
        results[name]={}
        groups={'wiki_all':main,'wiki_yellow_train':[r for r in main if r['m'] and r['split']=='train'],
                'wiki_yellow_test':[r for r in main if r['m'] and r['split']=='test'],
                'donnote_secondary':secondary}
        for group,rs in groups.items():
            herrors=[]; ierrors=[]; gerrors=[]
            for r in rs:
                h=fn(r); initial=ceil10((1e6-100*(r['B']+h))/r['N']); g=r['N']*initial+100*(r['B']+h)
                herrors.append(h-r['H_target']); ierrors.append(initial-r['I']); gerrors.append(g-r['G'])
            results[name][group]=dict(H=summarize(herrors),I=summarize(ierrors),G=summarize(gerrors),
                                     H_within1=sum(abs(e)<=1 for e in herrors),H_within2=sum(abs(e)<=2 for e in herrors),
                                     G_within100=sum(abs(e)<=100 for e in gerrors),G_within200=sum(abs(e)<=200 for e in gerrors))
        for r in main+secondary:
            h=fn(r); initial=ceil10((1e6-100*(r['B']+h))/r['N']); g=r['N']*initial+100*(r['B']+h)
            predictions.append(dict(model=name,source=r['source'],id=r['id'],level=r['level'],title=r['title'],split=r['split'],
                                    N=r['N'],B=r['B'],T=r['T'],nominal_T=nominal(r),m=r['m'],
                                    H_actual=r['H_target'],H_pred=h,I_actual=r['I'],I_pred=initial,G_actual=r['G'],G_pred=g,
                                    H_error=h-r['H_target'],I_error=initial-r['I'],G_error=g-r['G']))
    selected='fit_16.9_nominal_plus_.25'
    main_predictions=[p for p in predictions if p['model']==selected and p['source']=='wiki']
    invariants=dict(
        min_initial_from_observed_extra=summarize([ceil10((1e6-100*(r['B']+r['H_target']))/r['N'])-r['I'] for r in main]),
        G_below_million=sum(r['G']<1e6 for r in main),
        G_outside_one_initial_step=sum(not (0<=r['G']-1e6<10*r['N']) for r in main),
        G_not_multiple_of10=sum(r['G']%10!=0 for r in main),
    )
    out=dict(primary_count=len(main),secondary_count=len(secondary),models=results,invariants=invariants,
             categories={name:sum(test(r) for r in main) for name,test in {
                 'precision':lambda r:not r['m'] and not r['B'],
                 'balloon_only':lambda r:not r['m'] and r['B']>0,
                 'yellow':lambda r:r['m']>0}.items()},
             largest_G_errors=sorted(main_predictions,key=lambda p:abs(p['G_error']),reverse=True)[:12],
             largest_H_errors=sorted(main_predictions,key=lambda p:abs(p['H_error']),reverse=True)[:12])
    (args.output/'evaluation.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n')
    with (args.output/'predictions.csv').open('w',newline='',encoding='utf-8-sig') as f:
        writer=csv.DictWriter(f,fieldnames=list(predictions[0])); writer.writeheader();writer.writerows(predictions)
    with (args.output/'exclusions.csv').open('w',newline='',encoding='utf-8-sig') as f:
        fields=['source','id','level','title','quality_reasons','tenjo_consistent','I','N','tenjo','B','selected_version']
        writer=csv.DictWriter(f,fieldnames=fields);writer.writeheader()
        for r in rows:
            if not r['clean'] or not r['tenjo_consistent']:
                writer.writerow({k:(','.join(r[k]) if k=='quality_reasons' else r[k]) for k in fields})
    print(json.dumps(dict(primary_count=len(main),secondary_count=len(secondary),categories=out['categories'],
                          invariants=invariants,selected_results=results[selected],simple_results=results['17_nominal_floor'],
                          largest_G_errors=out['largest_G_errors'][:4]),ensure_ascii=False))


def universal(args):
    """Fit difficulty-aware hypotheses on training songs, freeze, then score test."""
    import numpy as np
    rows=json.loads((args.output/'aligned.json').read_text())
    data=[r for r in rows if r['clean'] and r['tenjo_consistent'] and
          (r['source']=='wiki' or r['match_source']=='donnote_api')]
    factor={1:.4,2:.5,3:2/3,4:1,5:1}
    for r in data:
        r['nominal_T']=r['T']+sum(5/b for b in r['roll_end_bpms'])
    train=[r for r in data if r['m'] and r['split']=='train']
    test=[r for r in data if r['m'] and r['split']=='test']
    # All candidate selection below uses train only. Test metrics are computed
    # only after candidate parameters have been fixed.
    candidates=[]
    for timing in ['raw','nominal']:
        x=np.array([(r['T'] if timing=='raw' else r['nominal_T'])*factor[r['level']] for r in train])
        y=np.array([r['H_target'] for r in train])
        for rate in np.arange(16.4,17.601,.005):
            for offset in [0,.25,.5,.75,1]:
                pred=np.floor(rate*x+offset+1e-5)
                err=abs(pred-y)
                candidates.append(dict(rate=round(float(rate),6),offset=offset,timing=timing,
                                       train_n=len(train),train_exact=int((err<1e-6).sum()),train_mae=float(err.mean())))
    candidates.sort(key=lambda c:(-c['train_exact'],c['train_mae']))
    best=candidates[0]
    independent={}
    for level in range(1,6):
        subset=[r for r in train if r['level']==level]
        x=np.array([r['nominal_T'] for r in subset]); y=np.array([r['H_target'] for r in subset])
        options=[]
        for rate in np.arange(16.4*factor[level],17.6*factor[level],.005):
            for offset in [0,.25,.5,.75,1]:
                errors=abs(np.floor(rate*x+offset+1e-5)-y)
                options.append(dict(rate=round(float(rate),6),offset=offset,exact=int((errors<1e-6).sum()),mae=float(errors.mean())))
        independent[level]=sorted(options,key=lambda c:(-c['exact'],c['mae']))[0]
    models={
        'naive_17_all_levels':lambda r:math.floor(17*r['T']+1e-5),
        'difficulty_17_nominal':lambda r:math.floor(17*factor[r['level']]*r['nominal_T']+1e-5),
        'difficulty_16.9_nominal_plus_.25':lambda r:math.floor(16.9*factor[r['level']]*r['nominal_T']+.25+1e-5),
        'difficulty_fitted':lambda r:math.floor(best['rate']*factor[r['level']]*(r['T'] if best['timing']=='raw' else r['nominal_T'])+best['offset']+1e-5),
        'independent_difficulty_fitted':lambda r:math.floor(independent[r['level']]['rate']*r['nominal_T']+independent[r['level']]['offset']+1e-5),
    }
    groups={'all':data,'yellow_train':train,'yellow_test':test}
    for level in range(1,6):
        groups['level_'+str(level)+'_test']=[r for r in test if r['level']==level]
    groups['precision']=[r for r in data if not r['m'] and not r['B']]
    groups['balloon_only']=[r for r in data if not r['m'] and r['B']]
    metrics={}; predictions=[]
    for name,predict in models.items():
        metrics[name]={}
        for group,rs in groups.items():
            hs=[]; ins=[]; gs=[]
            for r in rs:
                h=predict(r); i=ceil10((1e6-100*(r['B']+h))/r['N']); g=r['N']*i+100*(r['B']+h)
                hs.append(h-r['H_target']);ins.append(i-r['I']);gs.append(g-r['G'])
            metrics[name][group]=dict(H=summarize(hs),I=summarize(ins),G=summarize(gs),
                H_within1=sum(abs(e)<=1 for e in hs),H_within2=sum(abs(e)<=2 for e in hs),
                G_within100=sum(abs(e)<=100 for e in gs),G_within200=sum(abs(e)<=200 for e in gs))
        for r in data:
            h=predict(r); i=ceil10((1e6-100*(r['B']+h))/r['N']); g=r['N']*i+100*(r['B']+h)
            predictions.append(dict(model=name,source=r['source'],id=r['id'],level=r['level'],title=r['title'],split=r['split'],
                                    N=r['N'],B=r['B'],T=r['T'],nominal_T=r['nominal_T'],m=r['m'],star=r['star'],
                                    H_actual=r['H_target'],H_pred=h,I_actual=r['I'],I_pred=i,G_actual=r['G'],G_pred=g,
                                    H_error=h-r['H_target'],I_error=i-r['I'],G_error=g-r['G']))
    chosen=[r for r in predictions if r['model']=='difficulty_fitted']
    sensitivity={}
    for width in [1,2]:
        rs=[r for r in chosen if r['split']=='test' and r['m']]
        def stable(r):
            vals=[ceil10((1e6-100*(r['B']+max(0,r['H_pred']+delta)))/r['N']) for delta in [-width,width]]
            return vals[0]==vals[1]
        stable_rows=[r for r in rs if stable(r)]
        sensitivity[str(width)]=dict(n=len(stable_rows),I=summarize([r['I_error'] for r in stable_rows]),G=summarize([r['G_error'] for r in stable_rows]))
    out=dict(best_shared=best,difficulty_factor=factor,independent=independent,candidates_top10=candidates[:10],metrics=metrics,
             total=len(data),by_level=dict(collections.Counter(r['level'] for r in data)),
             invariants=dict(G_below_million=sum(r['G']<1e6 for r in data),
                             G_outside_one_initial_step=sum(not 0<=r['G']-1e6<10*r['N'] for r in data),
                             min_initial_from_observed_extra=summarize([ceil10((1e6-100*(r['B']+r['H_target']))/r['N'])-r['I'] for r in data])),
             sensitivity=sensitivity,
             worst_test=sorted([p for p in chosen if p['split']=='test'],key=lambda p:abs(p['G_error']),reverse=True)[:20],
             worst_H=sorted(chosen,key=lambda p:abs(p['H_error']),reverse=True)[:20])
    (args.output/'universal.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n')
    with (args.output/'universal_predictions.csv').open('w',newline='',encoding='utf-8-sig') as f:
        writer=csv.DictWriter(f,fieldnames=list(predictions[0]));writer.writeheader();writer.writerows(predictions)
    print(json.dumps(dict(total=len(data),by_level=out['by_level'],best_shared=best,independent=independent,
                          selected=metrics['difficulty_fitted'],sensitivity=sensitivity,invariants=out['invariants']),ensure_ascii=False))


def diagnose(args):
    import numpy as np
    rows=json.loads((args.output/'aligned.json').read_text())
    data=[r for r in rows if r['clean'] and r['tenjo_consistent'] and
          (r['source']=='wiki' or r['match_source']=='donnote_api')]
    u=json.loads((args.output/'universal.json').read_text()); best=u['best_shared']
    factors={1:.4,2:.5,3:2/3,4:1,5:1}
    def candidate(r):
        return math.floor(best['rate']*factors[r['level']]*(r['T']+sum(5/b for b in r['roll_end_bpms']))+best['offset']+1e-5)
    def supplied(r):
        return sum(math.floor(t*20+1e-5)+1 for t in r['roll_durations'])
    groups={'all':data,'yellow_test':[r for r in data if r['m'] and r['split']=='test']}
    for level in range(1,6):
        groups['level_'+str(level)+'_test']=[r for r in groups['yellow_test'] if r['level']==level]
    comparison={}
    for name,fn,use_true_i in [('supplied_known_I',supplied,True),('supplied_fallback_I',supplied,False),
                              ('candidate_known_I',candidate,True),('candidate_predict_I',candidate,False)]:
        comparison[name]={}
        for group,rs in groups.items():
            he,ie,ge=[],[],[]
            for r in rs:
                h=fn(r)
                if use_true_i:
                    initial=r['I']
                else:
                    initial=ceil10((1e6-100*(r['B']+(h if name.startswith('candidate') else 0)))/r['N'])
                g=r['N']*initial+100*(r['B']+h)
                he.append(h-r['H_target']);ie.append(initial-r['I']);ge.append(g-r['G'])
            comparison[name][group]=dict(H=summarize(he),I=summarize(ie),G=summarize(ge))
    train=[r for r in data if r['m'] and r['split']=='train']
    test=groups['yellow_test']
    def features(r):
        return [factors[r['level']]*r['T'],factors[r['level']]*sum(60/b for b in r['roll_end_bpms']),
                factors[r['level']]*r['m'],float(r['star']),r['N']/1000,r['B']/100,r['bpm_header']/100,
                *[int(r['level']==level) for level in range(1,6)]]
    x=np.array([features(r) for r in train]);xt=np.array([features(r) for r in test]);y=np.array([r['H_target'] for r in train]);yt=np.array([r['H_target'] for r in test])
    regressions=[]
    for name,cols in [('timing',[0,1,2,*range(7,12)]),('timing_star',[0,1,2,3,*range(7,12)]),
                      ('timing_notes_balloons',[0,1,2,4,5,*range(7,12)]),('timing_all',[*range(12)])]:
        coef=np.linalg.lstsq(x[:,cols],y,rcond=None)[0]
        regressions.append(dict(name=name,cols=cols,coefficients=coef.tolist(),train=summarize((np.rint(x[:,cols]@coef)-y).tolist()),test=summarize((np.rint(xt[:,cols]@coef)-yt).tolist())))
    by=collections.defaultdict(list)
    for r in data:
        if r['m']==1 and r['level']==4:
            by[(r['T'],tuple(r['roll_end_bpms']))].append(r)
    counterexamples=[]
    for key,rs in by.items():
        if len({r['H_target'] for r in rs})>1:
            counterexamples.append([{k:r[k] for k in ['id','title','level','star','T','roll_end_bpms','N','B','H_target','I','G']} for r in rs])
    source_timing={}
    for level in range(1,4):
        rs=[r for r in data if r['level']==level and r['m'] and r['source_roll_total'] is not None]
        source_timing[level]=dict(n=len(rs),T_difference=summarize([r['T']+sum(5/b for b in r['roll_end_bpms'])-r['source_roll_total'] for r in rs]),
                                 H_using_source_time=summarize([math.floor(best['rate']*factors[level]*r['source_roll_total']+best['offset']+1e-5)-r['H_target'] for r in rs]))
    # Explicitly assess the user's 60 hits/s cap on excluded unbreakable balloons;
    # this is exploratory and is not used to fit the regular model.
    special=[]
    for r in rows:
        if (r['source']=='wiki' or r['match_source']=='donnote_api') and r['quality_reasons']==['unbreakable_balloon']:
            capped=sum(min(k,math.floor(t*60+1e-5)) for k,t in zip(r['balloon_required'],r['balloon_durations']))
            h=candidate(r);i=ceil10((1e6-100*(capped+h))/r['N']);g=r['N']*i+100*(capped+h)
            special.append(dict(id=r['id'],level=r['level'],title=r['title'],B=r['B'],capped_B=capped,I_actual=r['I'],I_pred=i,G_actual=r['G'],G_pred=g))
    extension={}
    for reason in ['kusudama','branching']:
        rs=[r for r in rows if r['quality_reasons']==[reason] and r['tenjo_consistent'] and
            (r['source']=='wiki' or r['match_source']=='donnote_api')]
        ie=[];ge=[]
        for r in rs:
            h=candidate(r);i=ceil10((1e6-100*(r['B']+h))/r['N']);g=r['N']*i+100*(r['B']+h)
            ie.append(i-r['I']);ge.append(g-r['G'])
        extension[reason]=dict(n=len(rs),I=summarize(ie),G=summarize(ge))
    manifest=json.loads((args.output/'manifest.json').read_text())
    manifest['supplied_formula_sha256']=digest(Path('难度评价线计算公式.md'))
    (args.output/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
    out=dict(comparison=comparison,regressions=regressions,counterexamples=counterexamples,source_timing=source_timing,unbreakable_exploration=special,extension=extension,
             identities=len({(r['id'],r['level']) for r in data}),rows=len(data))
    assert out['identities']==out['rows'], 'duplicate chart identities in evaluation'
    assert not ({r['id'] for r in train} & {r['id'] for r in test}), 'song leakage between train/test'
    (args.output/'diagnostics.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(dict(comparison={k:v['yellow_test'] for k,v in comparison.items()},regressions=regressions,
                          counterexamples=counterexamples,source_timing=source_timing,extension=extension),ensure_ascii=False))


def report(args):
    """Publish compact, reviewable research artifacts, never production data."""
    import shutil
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    import numpy as np
    target=Path('docs/research/goku-formula-20261123')
    target.mkdir(parents=True,exist_ok=True)
    u=json.loads((args.output/'universal.json').read_text())
    d=json.loads((args.output/'diagnostics.json').read_text())
    manifest=json.loads((args.output/'manifest.json').read_text())
    manifest['research_script_sha256']=digest(Path(__file__))
    (target/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
    for name in ['universal.json','diagnostics.json','baseline.json','models.json']:
        shutil.copyfile(args.output/name,target/name)
    with (args.output/'universal_predictions.csv').open(encoding='utf-8-sig',newline='') as f:
        predictions=[r for r in csv.DictReader(f) if r['model']=='difficulty_fitted']
    with (target/'predictions.csv').open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=list(predictions[0]));w.writeheader();w.writerows(predictions)
    aligned=json.loads((args.output/'aligned.json').read_text())
    with (target/'exclusions.csv').open('w',encoding='utf-8-sig',newline='') as f:
        fields=['source','id','level','title','quality_reasons','tenjo_consistent','I','N','tenjo','B','selected_version']
        w=csv.DictWriter(f,fieldnames=fields);w.writeheader()
        for r in aligned:
            if r['source']!='wiki' and r['match_source']!='donnote_api':
                continue
            if not r['clean'] or not r['tenjo_consistent']:
                w.writerow({k:(','.join(r[k]) if k=='quality_reasons' else r[k]) for k in fields})
    test=[r for r in predictions if r['split']=='test' and int(r['m'])>0]
    plt.rcParams.update({'font.size':10,'axes.spines.top':False,'axes.spines.right':False})
    fig,axes=plt.subplots(1,3,figsize=(14,4.2))
    colors=['#4477aa','#66ccee','#228833','#cc6677','#aa3377']
    for level,color in zip(range(1,6),colors):
        rs=[r for r in test if int(r['level'])==level]
        axes[0].scatter([float(r['nominal_T']) for r in rs],[float(r['H_actual']) for r in rs],s=10,alpha=.6,color=color,label=['Easy','Normal','Hard','Oni','Ura'][level-1])
    axes[0].set(xlabel='Corrected yellow-roll duration (s)',ylabel='Observed required hits',title='Difficulty-dependent yellow-roll budget')
    axes[0].legend(fontsize=8)
    vals=[float(r['H_error']) for r in test]
    bins=np.arange(-22.5,22.51,1)
    axes[1].hist(vals,bins=bins,color='#4477aa')
    axes[1].set(xlabel='Predicted hits - observed hits',ylabel='Charts',xlim=(-5.5,5.5),title='Holdout yellow-hit error (601 charts)')
    axes[1].text(.04,.94,'Extreme errors outside view included in metrics',transform=axes[1].transAxes,va='top',fontsize=7)
    comparison=d['comparison']
    names=['Supplied\nknown I','Supplied\nfallback I','Candidate\nknown I','Candidate\npredict I']
    keys=['supplied_known_I','supplied_fallback_I','candidate_known_I','candidate_predict_I']
    mae=[comparison[k]['yellow_test']['G']['mae'] for k in keys]
    axes[2].bar(names,mae,color=['#cc6677','#aa3377','#66ccee','#4477aa'])
    axes[2].set(yscale='log',ylabel='Mean absolute error (score points; log scale)',title='End-to-end goku score prediction')
    for i,v in enumerate(mae):
        axes[2].text(i,v*1.12,f'{v:,.1f}',ha='center',fontsize=9)
    fig.tight_layout()
    fig.savefig(target/'backtest.png',dpi=170)
    plt.close(fig)
    m=u['metrics']['difficulty_fitted'];best=u['best_shared']
    def acc(metric):
        return f"{metric['exact']}/{metric['n']}（{100*metric['exact']/metric['n']:.2f}%）"
    text=f'''AC16 极分数线与初值：数据回测研究
日期：2026-11-23（Asia/Shanghai）

结论
可提出高准确率的初值估算模型；尚未找出能精确还原所有黄条曲极线的通用公式。
这次拟合不改写任何歌曲数据、线上算法或用户提供的公式文件。

一、定义与结构
N：当前谱面的普通可判定音符数；大音符只计一个。
I：AC16 单良初值，单位10分。
B：可击破气球所需打数之和；每打100分，没有另加爆破奖励。
H：用于极线的黄条预算打数，并非机器上限或玩家最多可打数。
G：极线，不是理论最高分。
ceil10(x)=10*ceil(x/10)。

假设：I = ceil10((1,000,000 - 100*(B+H))/N)
      G = N*I + 100*(B+H)

完全精度曲：B=H=0。
纯可击破气球曲：H=0。
这还引入了“选择满足100万的最小初值”的假设，不能只凭用户给定条件逻辑证明。
主分析中完全精度曲{m['precision']['I']['n']}谱、纯气球曲{m['balloon_only']['I']['n']}谱，初值和极线均100%精确命中。
其中新鲜 Wiki 目标分别117谱、137谱，其余来自Donnote缓存的不同难度。
观察到所有入选谱面满足 1,000,000 <= G < 1,000,000+10*N；这是结构一致性，不能当作独立的预测准确率。

二、黄条经验公式（未证实为官方规则）
从当前 ESE TJA 解析每条黄条实际起止时长t_j；发生BPM变化时按时间轴积分。
令 D=sum(t_j+5/b_j)，b_j是该黄条结束处BPM。
5/BPM相当于1/12拍；这是对当前谱面端点口径的经验修正，不能对其他TJA格式盲目套用。
令难度系数 a：简单0.4，普通0.5，困难2/3，鬼1，里鬼1。
训练集选出的共同系数 c={best['rate']}，偏置 q={best['offset']}。
H_hat=floor(c*a*D+q)，再代入上面的初值与极线公式。
有效参考打速约为6.75、8.44、11.26、16.89、16.89打/秒。
这些小数是拟合值，不应理解为已经破解了官方常量。

三、数据和方法
读取当前 song_score.json 的 Wiki 目标，以及全难度缓存中 match_source=donnote_api 的简单/普通/困难记录。
不把缓存中复制的 Wiki 鬼/里鬼记录重复算作证据。原始文件哈希与解析器哈希见manifest.json。
只按虹ID和难度关联已有TJA映射；要求TJA音符数与目标最大连击数一致。
主分析排除分歧、双打、解析警告、物量不符、目标缺失、不可击破气球和くすだま。
额外要求天井分=N*I+100*B，防止气球元数据或版本错配。筛选不使用候选预测误差。
共{u['total']}个不同谱面，按难度：{json.dumps(u['by_level'],ensure_ascii=False)}。
同曲所有难度进入同一组：sha256(song_id)前8位整数模5为0时进入留出组，其余训练。
黄条训练{m['yellow_train']['H']['n']}谱，留出{m['yellow_test']['H']['n']}谱；参数选择只看训练组。
这是探索性留出验证，不是事前注册、一次性封存的最终测试集。Donnote缓存生成来源缺少完整审计，不能将其视为官方独立认证。
SCOREINIT/SCOREDIFF没有参与特征；预测时没有使用目标初值、极线或由极线反推的H。
H_target=(G-tenjo)/100只用作监督标签和评价。

四、主模型结果（全部为独立谱面）
黄条留出：H精确命中{acc(m['yellow_test']['H'])}，平均误差{m['yellow_test']['H']['mae']:.3f}打。
初值精确命中{acc(m['yellow_test']['I'])}；所有初值误差不超过10分。
极线精确命中{acc(m['yellow_test']['G'])}；平均绝对误差{m['yellow_test']['G']['mae']:.2f}分。
极线误差<=100分：{m['yellow_test']['G_within100']}/{m['yellow_test']['G']['n']}；<=200分：{m['yellow_test']['G_within200']}/{m['yellow_test']['G']['n']}。
P95绝对误差{m['yellow_test']['G']['p95']}分；最大{m['yellow_test']['G']['maximum']}分，不能宣称“所有歌曲误差仅100分”。
训练H精确率为{acc(m['yellow_train']['H'])}，与留出接近。

五、对用户提供文档的回测
原文：R=sum(floor(t_j*20)+1)，缺初值时I=ceil10((1,000,000-100*B)/N)。
两处核心问题：各难度统一20打/秒；补初值时没有从100万预算中扣黄条得分。
用相同601个黄条留出谱面、相同TJA时长进行公平比较：
'''
    for name,label in [('supplied_known_I','原公式，已有正确初值'),('supplied_fallback_I','原公式，同时估算初值'),
                       ('candidate_known_I','本次候选，已有正确初值'),('candidate_predict_I','本次候选，同时估算初值')]:
        v=d['comparison'][name]['yellow_test']
        text+=f"{label}：极线精确{acc(v['G'])}，MAE={v['G']['mae']:.2f}分，P95={v['G']['p95']}分，最大={v['G']['maximum']}分。\n"
    text+='''
六、为什么少数极线误差很大
初值向上取整是阶梯函数。H错1打时，I可能跨过10分边界，导致G变化约10*N-100分。
例：夏祭り鬼谱 N=488，B=18，实际H=76、I=2030、G=1000040。
候选H=75会使I升为2040、G=1004820，极线误差4780分。
如已有可靠初值，直接使用它，避免这一阶梯放大；但H仍然不是完全准确。

七、尚未解决
相同黄条时长、结束BPM，仍有不同H：Space-Time Emergency与くまもとサプライズ！
都是鬼谱、1条黄条、TJA时长0.566667秒、结束BPM150，H分别11与10。
这表明“仅由当前TJA时长和结束BPM决定H”的模型不充分，或源谱面/版本/端点存在差异。
加入星级、N、B、全曲初始BPM的线性模型没有超过简单候选的留出准确率；不能据此证明这些因素绝对无影响。
逐条与总量取整、约16.5~17.5打/秒、BPM端点修正和固定帧长修正均做了对照，未达到全量精确解释。
低难度若使用原数据自己的roll_total_seconds，H误差全部收敛到1打以内；说明TJA版本和时长口径是部分误差来源，但仍不能证明官方取整规则。
对不可击破气球尝试min(要求打数,floor(时长*60))，仍无法统一解释；不可据此直接扩展为生产公式。
くすだま和分歧的独立扩展结果见diagnostics.json；未混入主分析的准确率。

八、复现与产物
脚本：scripts/research/goku_formula_backtest.py
依赖：Python 3、NumPy、Matplotlib、现有纯TJA解析器。
所有阶段通过bash scripts/memory/run_qa.sh隔离运行，生产数据只读。
命令模板：
bash scripts/memory/run_qa.sh /usr/bin/python3 scripts/research/goku_formula_backtest.py --output /var/tmp/taiko-goku-formula-20261123 --stage STAGE
依次运行extract、fit、universal、diagnose、report；refine和evaluate为可选探索。
predictions.csv：主候选逐谱预测、误差、训练/留出分组。
exclusions.csv：已匹配记录的排除原因；未匹配计数见manifest.json。
universal.json：模型参数、全部指标、极端误差及取整敏感性。
diagnostics.json：原公式对照、额外变量、端点口径和特殊谱面探索。
backtest.png：难度分层、误差分布、公式对照图。

外部背景资料（只作计分规则及端点口径参考，没有用其文字替代数据回测）
https://wikiwiki.jp/taiko-fumen/システム/配点
https://wikiwiki.jp/taiko-fumen/作品/新AC/極スコア/おに
'''
    (target/'report.txt').write_text(text)
    print(json.dumps(dict(report=str(target/'report.txt'),rows=len(predictions),chart=str(target/'backtest.png'))))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--data', type=Path, default=Path('/home/sigaer/taiko/songs'))
    ap.add_argument('--tja-root', type=Path, default=Path('/home/sigaer/git/ESE_autosync'))
    ap.add_argument('--parser', type=Path, default=Path('/home/sigaer/taiko-bot/packages/sakura-taiko-core/core/parser/tja.py'))
    ap.add_argument('--output', type=Path, required=True)
    ap.add_argument('--stage', choices=['extract','explore','fit','refine','evaluate','universal','diagnose','report'], default='extract')
    args = ap.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    if args.stage == 'extract':
        build_dataset(args)
    if args.stage == 'report':
        report(args)
    elif args.stage == 'diagnose':
        diagnose(args)
    elif args.stage == 'universal':
        universal(args)
    elif args.stage == 'evaluate':
        evaluate(args)
    elif args.stage == 'refine':
        refine(args)
    elif args.stage == 'fit':
        fit(args)
    else:
        explore(args)


if __name__ == '__main__':
    main()
