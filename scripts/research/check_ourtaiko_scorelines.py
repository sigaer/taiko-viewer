#!/usr/bin/env python3
"""Replay OurTaikoPlay scoring formula on the frozen document-backtest cohort.

Uses the local Python TJA parser, not Unity/TJAParser. No target values are
inputs to the prediction. Run through scripts/memory/run_qa.sh.
"""
import argparse
import collections
import csv
import importlib.util
import json
import math
from pathlib import Path
import struct
import sys

import goku_formula_backtest as features
from check_document_scorelines import stats, RATIOS


def f32(x):
    return struct.unpack('f', struct.pack('f', x))[0]


RATE = f32(16.920079999994086)


def predict(n, b, milliseconds):
    # C#: budget arithmetic is float32; multiplication by the double-valued
    # DrumrollMilliseconds promotes the remaining expressions to double.
    budget = f32(f32(1000000) - f32(f32(b) * f32(100)))
    initial = 1000000 if n == 0 else math.ceil((budget-RATE*milliseconds/1000*100)/n/10)*10
    hits = math.ceil(RATE*milliseconds/1000/10)*10
    ceiling = int(min(2147483647, max(1000000, initial*n+b*100+hits*100)))
    return initial, ceiling, hits


def summarize(rows):
    errors = [r['M_error'] for r in rows]
    lines, ranks, all_correct = [], collections.defaultdict(list), 0
    for r in rows:
        predicted = {k: (r['pred_M'] if k == 'goku' else p*10000) for k,p in RATIOS.items()}
        es = [predicted[k]-r['actual_lines'][k] for k in RATIOS]
        lines.extend(es)
        all_correct += all(e == 0 for e in es)
        for k,e in zip(RATIOS, es):
            ranks[k].append(e)
    return dict(charts=len(rows), songs=len({r['id'] for r in rows}),
                G=stats([r['G_error'] for r in rows if r['actual_G'] > 0]), M=stats(errors),
                all_seven_exact=all_correct,
                all_seven_exact_pct=round(all_correct*100/len(rows), 4) if rows else None,
                lines=stats(lines), per_rank={k:stats(v) for k,v in ranks.items()})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--baseline', type=Path, default=Path('/var/tmp/taiko-scoreline-formula-20261123'))
    ap.add_argument('--output', type=Path, required=True)
    ap.add_argument('--tja-root', type=Path, default=Path('/home/sigaer/git/ESE_autosync'))
    ap.add_argument('--parser', type=Path, default=Path('/home/sigaer/taiko-bot/packages/sakura-taiko-core/core/parser/tja.py'))
    args = ap.parse_args()
    manifest = json.loads((args.baseline/'manifest.json').read_text())
    for name, fingerprint in manifest['inputs'].items():
        if features.digest(Path(name)) != fingerprint:
            raise RuntimeError('Baseline input changed: '+name)
    if features.digest(args.parser) != manifest['parser_sha256']:
        raise RuntimeError('Baseline parser changed')
    raw_rows = json.loads((args.baseline/'rows.json').read_text())
    spec = importlib.util.spec_from_file_location('ourtaiko_backtest_parser', args.parser)
    parser = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = parser
    spec.loader.exec_module(parser)
    # Published source regression examples. These check arithmetic only.
    assert predict(3, 0, 0)[:2] == (333340, 1000020)
    assert predict(4, 102, 1500)[:2] == (246820, 1000480)
    assert predict(2, 0, 3000)[:2] == (497470, 1000940)
    rows, cache = [], {}
    for raw in raw_rows:
        if 'local_M' not in raw:
            continue
        path = args.tja_root/raw['tja_path']
        if path not in cache:
            if features.digest(path) != raw['tja_sha256']:
                raise RuntimeError('TJA changed: '+str(path))
            cache[path] = features.extract_features(parser, features.read_tja(path))
        f = cache[path][features.COURSES[raw['level']-1]]
        assert f['notes_tja'] == raw['N'] and f['roll_durations'] == raw['roll_durations'], 'baseline feature mismatch'
        assert all(x is not None for x in f['balloon_required']), 'missing balloon count'
        b = sum(min(100,x) for x in f['balloon_required'])
        milliseconds = sum(t*1000 for t in f['roll_durations'])
        initial, ceiling, hits = predict(raw['N'], b, milliseconds)
        r = dict(raw, pred_G=initial, pred_M=ceiling, pred_R=hits, capped_B=b,
                 milliseconds=milliseconds, G_error=initial-raw['actual_G'], M_error=ceiling-raw['actual_M'])
        rows.append(r)
    repo = Path(__file__).resolve().parents[2]
    timing_path = repo/'docs/research/goku-local-20261123/timing_diagnostics.csv'
    primary = set()
    if timing_path.is_file():
        local = {(r['id'],r['level']):r for r in json.loads(Path('/home/sigaer/taiko/songs/taiko_goku_onis.json').read_text())}
        with timing_path.open(encoding='utf-8-sig') as f:
            for r in csv.DictReader(f):
                key = int(r['id']), int(r['level'])
                target = local[key]
                assert (int(r['N']),int(r['I']),int(r['G'])) == (target['max_combo'],target['initial_points'],target['goku_score']), 'cohort target changed'
                # CSV timing_status is the OLD Wiki gate; reconstruct the later
                # local gate exactly as goku_local_constraints.py does.
                expected = float(r['nominal_T'] if target['match_source'] == 'donnote_api' else r['raw_T'])
                actual = target.get('roll_total_seconds')
                if isinstance(actual, (int,float)) and abs(expected-actual) <= .001:
                    primary.add(key)
    groups = {'all': rows, 'no_flags': [r for r in rows if not r['flags']],
              'yellow': [r for r in rows if r['roll_count']],
              'no_yellow': [r for r in rows if not r['roll_count']],
              'oni_and_ura': [r for r in rows if r['level'] in (4,5)],
              'existing_local_consistent_yellow': [r for r in rows if (r['id'],r['level']) in primary]}
    groups.update({'level_'+str(level): [r for r in rows if r['level'] == level] for level in range(1,6)})
    summary = dict(scope=dict(baseline_charts=len(raw_rows), evaluated=len(rows), skipped=len(raw_rows)-len(rows),
                              capped_balloon_charts=sum(r['B'] != r['capped_B'] for r in rows),
                              existing_consistent_cohort=len(primary)),
                   groups={name:summarize(rs) for name,rs in groups.items()},
                   baseline_document_M=stats([r['local_M']-r['actual_M'] for r in rows]),
                   examples=[{k:r.get(k) for k in ('id','level','title','N','B','capped_B','milliseconds','pred_G','actual_G','pred_R','actual_R','pred_M','actual_M','M_error')} for r in rows if r['id'] in (461,555) and r['level']==4])
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output/'summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2)+'\n')
    with (args.output/'charts.csv').open('w', newline='', encoding='utf-8-sig') as out:
        fields = ['id','level','title','source','N','B','capped_B','milliseconds','pred_G','actual_G','G_error','pred_R','actual_R','pred_M','actual_M','M_error','flags']
        writer = csv.DictWriter(out, fieldnames=fields)
        writer.writeheader()
        for r in rows:
            writer.writerow({k: ','.join(r[k]) if k == 'flags' else r.get(k) for k in fields})
    source_root=Path('/home/sigaer/git/OurTaikoPlay/Assets/OurTaiko/Runtime/Core')
    fingerprints={str(p):features.digest(p) for p in [Path(__file__),args.parser,args.baseline/'rows.json',args.baseline/'manifest.json',
                  source_root/'ShinuchiScore.cs', source_root/'ChartStatistics.cs', source_root/'ScoreRankUtil.cs']}
    if timing_path.is_file():
        fingerprints[str(timing_path)] = features.digest(timing_path)
    for name, fingerprint in manifest['inputs'].items():
        if features.digest(Path(name)) != fingerprint:
            raise RuntimeError('Input changed during run: '+name)
    (args.output/'manifest.json').write_text(json.dumps(dict(inputs=fingerprints, rate_float32=RATE,
        method='Fixed OurTaikoPlay formula, no fitting, Python parser durations rounded to 6 decimals; same 5210-chart baseline cohort. Balloon budget caps EACH event at 100. Not a Unity end-to-end test.',
        uncertainty='Shared local parser counts 1-4 and selects M branch; engine-specific Kadon/branch/timing differences are not validated.',
        regression_examples_passed=3),ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(dict(scope=summary['scope'], groups={k:{m:v for m,v in s.items() if m not in ('per_rank','lines')} for k,s in summary['groups'].items()}, examples=summary['examples']),ensure_ascii=False))


if __name__ == '__main__':
    main()
