#!/usr/bin/env python3
"""Chart-only endpoint hypotheses checked against independently supplied times.

Exploratory analysis, not a game implementation or authorization to edit TJAs.
Run through scripts/memory/run_qa.sh. Exact arithmetic keeps score boundaries.
"""
from __future__ import annotations
import collections
from fractions import Fraction as F
import importlib.util
import json
from pathlib import Path
import re
import sys

from goku_formula_backtest import COURSES, digest, read_tja
from goku_local_constraints import TJAS
from goku_bpm_backtest import PARSER
from goku_internal_time_backtest import read_csv, save_csv, save_json, FIELDS

ROOT = Path(__file__).resolve().parents[2]
OUT = Path('/var/tmp/taiko-goku-endpoints-20261123')
COEFF = {1:F(6), 2:F('7.5'), 3:F(10), 4:F(15), 5:F(15)}


def number(s):
    m = re.search(r'[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?', s)
    if not m:
        raise ValueError('Invalid numeric command')
    return F(m.group())


def parse_all(rows):
    spec = importlib.util.spec_from_file_location('endpoint_tja', PARSER)
    parser = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = parser
    spec.loader.exec_module(parser)
    by_path = collections.defaultdict(list)
    for row in rows:
        by_path[row['tja_path']].append(row)
    for path, entries in by_path.items():
        file = TJAS/path
        if digest(file) != entries[0]['tja_sha256']:
            raise ValueError('TJA hash changed: '+path)
        lines = read_tja(file).splitlines()
        header = next((number(s.split(':',1)[1]) for s in lines if s.strip().upper().startswith('BPM:')), F(120))
        wanted = {COURSES[int(r['level'])-1]:r for r in entries}
        for block in parser._split_courses(lines):
            key = parser._COURSE_KEY.get(block.name, block.name)
            if key not in wanted:
                continue
            row = wanted.pop(key)
            _, paths = parser._expand_branches(block.chart_lines)
            now = beat = F(0)
            bpm, ratio = header, F(1)
            active = None
            gogo = False
            scroll = '1'
            rolls, notes = [], []
            for mi, measure in enumerate(parser._build_measures(paths['M']), 1):
                chars = ''.join(c.text for c in measure.components if isinstance(c, parser._NoteChunk))
                slots = len(chars)
                current_ratio = ratio
                for c in measure.components:
                    if isinstance(c, parser._NoteChunk) and c.text:
                        break
                    if isinstance(c, parser._Command) and c.name == 'MEASURE':
                        current_ratio = F(c.arg.replace(' ',''))
                step = 4*current_ratio/slots if slots else F(0)
                slot = 0
                for c in measure.components:
                    if isinstance(c, parser._Command):
                        if c.name == 'BPMCHANGE': bpm = number(c.arg)
                        elif c.name == 'MEASURE': ratio = F(c.arg.replace(' ',''))
                        elif c.name == 'DELAY':
                            delta = max(F(0),number(c.arg))
                            now += delta
                            if active is not None: active['delay'] += delta
                        elif c.name == 'GOGOSTART': gogo = True
                        elif c.name == 'GOGOEND': gogo = False
                        elif c.name == 'SCROLL': scroll = c.arg
                        continue
                    for ch in c.text:
                        if ch in '1234': notes.append((now, beat))
                        if ch in '5679' and active is None:
                            active = dict(type=ch, start=now, start_beat=beat,
                                start_local=slot*step, start_bpm=bpm, start_measure=mi,
                                start_slots=slots, start_slot=slot, start_gogo=gogo, start_scroll=scroll,
                                delay=F(0), segments=[])
                        elif ch == '8' and active is not None:
                            active.update(end=now, duration=now-active['start'], end_beat=beat,
                                end_local=slot*step, end_bpm=bpm, end_measure=mi,
                                end_slots=slots, end_slot=slot, end_gogo=gogo, end_scroll=scroll,
                                end_measure_ratio=current_ratio, end_step_beats=step,
                                end_is_last_nonzero=not any(c != '0' for c in chars[slot+1:]),
                                end_measure_chars=chars if len(chars)<=192 else '(long measure)',
                                tail=5/bpm)
                            if active['type'] in '56': rolls.append(active)
                            active = None
                        now += step*60/bpm
                        beat += step
                        if active is not None:
                            if active['segments'] and active['segments'][-1][1]==bpm:
                                active['segments'][-1][0] += step
                            else: active['segments'].append([step,bpm])
                        slot += 1
                if not slots:
                    now += current_ratio*240/bpm
                    beat += 4*current_ratio
                    if active is not None: active['segments'].append([4*current_ratio,bpm])
            if active or len(rolls) != int(row['roll_count']):
                raise ValueError('Endpoint count mismatch')
            raw = sum((q['duration'] for q in rolls), F(0))
            if 'exact_raw_tja_seconds' in row:
                if raw != F(row['exact_raw_tja_seconds']):
                    raise ValueError('Independent exact duration mismatch')
            else:
                if abs(float(raw)-row['raw_T'])>1e-6:
                    raise ValueError('Independent float duration mismatch')
                row['exact_raw_tja_seconds'] = str(raw)
            for q in rolls:
                if sum((b*60/p for b,p in q['segments']),q['delay']) != q['duration']:
                    raise ValueError('Segment integration mismatch')
                following = next(((t,b) for t,b in notes if t >= q['end']), None)
                q['next_note_gap'] = None if following is None else following[0]-q['end']
                q['next_note_beat_gap'] = None if following is None else following[1]-q['end_beat']
            row['rolls'] = rolls
        if wanted:
            raise ValueError('Missing course')


def on_grid(x, divisions):
    return (x*divisions).denominator == 1


def marked(q, divisions, absolute=False):
    x = q['end_beat'] if absolute else q['end_local']
    return not on_grid(x, divisions) and on_grid(x+F(1,12), divisions)


def hit(t, level):
    k = int(t*COEFF[int(level)]//1)
    return (9*k+7)//8


def quantized_period(bpm, method):
    us = 60_000_000/bpm
    if method == 'nearest_us': return F(int((us+F(1,2))//1),1_000_000)
    if method == 'floor_us': return F(int(us//1),1_000_000)
    if method == 'nearest_10us': return F(int((us/10+F(1,2))//1),100_000)
    raise ValueError(method)


def models(row):
    qs = row['rolls']
    raw = F(row['exact_raw_tja_seconds'])
    ts = {'raw':raw, 'all_48th':raw+sum((q['tail'] for q in qs), F(0))}
    for div in [1,2,3,4,6]:
        ts[f'before_grid_{div}'] = raw+sum((q['tail'] for q in qs if marked(q,div)), F(0))
    ts['before_grid_4_absolute'] = raw+sum((q['tail'] for q in qs if marked(q,4,True)), F(0))
    ts['end_slot_duration'] = raw+sum((q['end_step_beats']*60/q['end_bpm'] for q in qs), F(0))
    for div in [2,4]:
        ts[f'off_grid_{div}_48th'] = raw+sum((q['tail'] for q in qs if not on_grid(q['end_local'],div)),F(0))
        ts[f'off_grid_{div}_small_slot'] = raw+sum((min(F(1,12),q['end_step_beats'])*60/q['end_bpm']
            for q in qs if not on_grid(q['end_local'],div)),F(0))
        ts[f'ceil_grid_{div}_within_48th'] = raw+sum((gap*60/q['end_bpm'] for q in qs
            if (gap:=F(-(-(q['end_local']*div).numerator//(q['end_local']*div).denominator),div)-q['end_local'])<=F(1,12)),F(0))
    ts['small_slot_only'] = raw+sum((q['end_step_beats']*60/q['end_bpm']
        for q in qs if q['end_step_beats']<=F(1,12)),F(0))
    for name, fn in [
        ('big_only', lambda q:q['type']=='6'),
        ('small_only', lambda q:q['type']=='5'),
        ('gogo_only', lambda q:q['end_gogo']),
        ('nongogo_only', lambda q:not q['end_gogo']),
        ('last_nonzero_only', lambda q:q['end_is_last_nonzero']),
    ]:
        ts[name] = raw+sum((q['tail'] for q in qs if fn(q)), F(0))
    for method in ['nearest_us','floor_us','nearest_10us']:
        quant_raw = sum((sum((b*quantized_period(p,method) for b,p in q['segments']),q['delay']) for q in qs),F(0))
        ts['raw_'+method] = quant_raw
        ts['all_48th_'+method] = quant_raw+sum((quantized_period(q['end_bpm'],method)/12 for q in qs),F(0))
        ts['off_grid_4_small_slot_'+method] = quant_raw+sum((min(F(1,12),q['end_step_beats'])*quantized_period(q['end_bpm'],method)
            for q in qs if not on_grid(q['end_local'],4)),F(0))
    return ts


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    source = ROOT/'docs/research/goku-48th-20261123/all_comparisons.csv'
    rows = read_csv(source)
    internal_path = ROOT/'国行CHN3209_曲目内部精确连打秒数.csv'
    internal_hash = digest(internal_path)
    internal = {(r['uniqueId'],str(level)):r[field] for r in read_csv(internal_path)
                for level,field in enumerate(FIELDS,1) if r[field].strip()}
    for r in rows:
        if F(internal[r['id'],r['level']]) != F(r['internal_time_text']):
            raise ValueError('Internal table changed since cohort construction')
    if '--cached' in sys.argv:
        manifest = json.loads((OUT/'manifest.json').read_text())
        if manifest['source_sha256'] != digest(source): raise ValueError('Endpoint source changed')
        checked = {}
        for r in rows:
            path = TJAS/r['tja_path']
            if path not in checked: checked[path] = digest(path)
            if checked[path]!=r['tja_sha256']: raise ValueError('Cached TJA changed: '+str(path))
        grouped = collections.defaultdict(list)
        fractions = ['start','start_beat','start_local','start_bpm','end','duration','end_beat','end_local','end_bpm',
                     'end_measure_ratio','end_step_beats','tail','next_note_gap','next_note_beat_gap','delay']
        integers = ['start_measure','start_slots','start_slot','end_measure','end_slots','end_slot']
        booleans = ['start_gogo','end_gogo','end_is_last_nonzero']
        for q in read_csv(OUT/'rolls.csv'):
            for key in fractions: q[key] = F(q[key]) if q[key] else None
            for key in integers: q[key] = int(q[key])
            for key in booleans: q[key] = q[key]=='True'
            q['segments'] = [[F(b),F(p)] for b,p in json.loads(q['segments'])]
            grouped[q['id'],q['level']].append(q)
        for row in rows:
            row['rolls'] = grouped[row['id'],row['level']]
            if len(row['rolls'])!=int(row['roll_count']): raise ValueError('Cache count mismatch')
            if sum((q['duration'] for q in row['rolls']),F(0))!=F(row['exact_raw_tja_seconds']):
                raise ValueError('Cache raw duration mismatch')
    else:
        parse_all(rows)
    event_rows, comparisons = [], []
    for r in rows:
        base = {k:r[k] for k in ['id','code','title','level','difficulty','tja_path','category','roll_count','internal_time_text']}
        target = F(r['internal_time_text'])
        pred = models(r)
        for i,q in enumerate(r['rolls'],1):
            event_rows.append(base | dict(roll_number=i) | {k:str(v) if isinstance(v,F) else v for k,v in q.items()} |
                              {f'before_grid_{d}':marked(q,d) for d in [1,2,3,4,6]} |
                              dict(segments=json.dumps([[str(b),str(p)] for b,p in q['segments']])))
        comparisons.append(base | dict(raw_seconds=float(F(r['exact_raw_tja_seconds'])),
            internal_seconds=float(target), H_internal=hit(target,r['level']),
            **{name+'_error_ms':float((v-target)*1000) for name,v in pred.items()},
            **{name+'_H':hit(v,r['level']) for name,v in pred.items()},
            **{f'before_grid_{d}_count':sum(marked(q,d) for q in r['rolls']) for d in [1,2,3,4,6]}))
    results = {}
    for name in models(rows[0]):
        err = [r[name+'_error_ms'] for r in comparisons]
        results[name] = dict(n=len(rows), within_1ms=sum(abs(e)<=1 for e in err),
            within_10us=sum(abs(e)<=.01 for e in err),
            H_exact=sum(r[name+'_H']==r['H_internal'] for r in comparisons),
            mae_ms=sum(map(abs,err))/len(err),
            by_old_category={cat:dict(n=sum(r['category']==cat for r in comparisons),
                within_1ms=sum(r['category']==cat and abs(r[name+'_error_ms'])<=1 for r in comparisons))
                for cat in ['per_roll_48th','raw','other']})
    singles = [r for r in rows if len(r['rolls'])==1]
    single_stats = {}
    for category in ['per_roll_48th','raw','other']:
        selected = [r['rolls'][0] for r in singles if r['category']==category]
        single_stats[category] = dict(n=len(selected),
            end_local=collections.Counter(str(q['end_local']) for q in selected),
            end_slots=collections.Counter(q['end_slots'] for q in selected),
            types=collections.Counter(q['type'] for q in selected),
            before_grids={d:sum(marked(q,d) for q in selected) for d in [1,2,3,4,6]})
    summary = dict(models=results,single_rolls=single_stats)
    alternate = json.loads((ROOT/'docs/research/goku-48th-20261123/supplied_yozakura.json').read_text())
    parse_all([alternate])
    target = F(alternate['internal_time_text'])
    save_json(OUT/'supplied_yozakura.json', {k:v for k,v in alternate.items() if k!='rolls'} | dict(
        models={name:dict(seconds=float(t),exact_seconds=str(t),error_ms=float((t-target)*1000),H=hit(t,5))
                for name,t in models(alternate).items()}))
    save_json(OUT/'summary.json',summary)
    save_csv(OUT/'rolls.csv',event_rows)
    save_csv(OUT/'comparisons.csv',comparisons)
    save_json(OUT/'manifest.json',dict(source=str(source),source_sha256=digest(source),script_sha256=digest(Path(__file__)),
        internal_source=str(internal_path),internal_source_sha256=internal_hash,
        selection='All prior 2090 structurally valid charts with internal durations, without filtering on time/score residuals.',
        note='Exploratory hypotheses on a previously examined sample; not independent causal evidence.'))
    if digest(internal_path)!=internal_hash: raise ValueError('Internal time input changed during audit')
    print(json.dumps(summary,ensure_ascii=False,indent=2))
    chosen = {844,86,762,976,721,958,278,310,60,315,518}
    for r,c in zip(rows,comparisons):
        if int(r['id']) in chosen and int(r['level']) >= 3:
            print(json.dumps({k:c[k] for k in ['title','level','category','roll_count','all_48th_error_ms','before_grid_4_error_ms']} |
                dict(ends=[dict(end=str(q['end_local']),slots=q['end_slots'],measure=q['end_measure'],type=q['type'],gogo=q['end_gogo'],mark=marked(q,4)) for q in r['rolls']]),ensure_ascii=False))


if __name__ == '__main__':
    main()
