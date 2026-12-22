#!/usr/bin/env python3
"""Read-only backtest of 难度评价线计算公式.md; use memory/run_qa.sh.

No parameter fitting or target-derived inputs in the local prediction. The
known-M and known-initial scenarios are explicitly diagnostic, not predictions.
"""
from __future__ import annotations

import argparse
import collections
import csv
import importlib.util
import json
import math
from pathlib import Path
import statistics
import sys

import goku_formula_backtest as features

RATIOS = dict(baicui=50, tongcui=60, yincui=70, jinya=80, fenya=90, ziya=95, goku=100)


def headers(parser, text):
    """Read single-player course headers, keeping global defaults."""
    result, global_fields, fields = {}, {}, {}
    course, style, in_chart = None, 'SINGLE', False
    for raw in text.splitlines():
        line = parser._strip_comment(raw).strip().lstrip('\ufeff')
        upper = line.upper()
        if upper.startswith('COURSE:'):
            name = line.split(':', 1)[1].strip().lower()
            course = parser._COURSE_KEY.get(name, name)
            fields, style = dict(global_fields), 'SINGLE'
        elif upper.startswith('#START'):
            in_chart = True
            if course and style == 'SINGLE' and course not in result:
                result[course] = dict(fields)
        elif upper.startswith('#END'):
            in_chart = False
        elif not in_chart and ':' in line:
            key, value = line.split(':', 1)
            key, value = key.upper(), value.strip()
            if key == 'STYLE':
                style = value.upper()
            elif key in ('SCOREINIT', 'SCOREDIFF', 'SCOREMODE'):
                (global_fields if course is None else fields)[key] = value
    return result


def stats(errors):
    values = sorted(abs(x) for x in errors)
    n = len(values)
    if not n:
        return {'n': 0}
    return dict(n=n, exact=sum(x == 0 for x in values),
                exact_pct=round(100 * sum(x == 0 for x in values) / n, 4),
                mae=round(statistics.mean(values), 4), median=statistics.median(values),
                p95=values[math.ceil(.95*n)-1], maximum=values[-1],
                within_10=sum(x <= 10 for x in values),
                within_100=sum(x <= 100 for x in values),
                within_1000=sum(x <= 1000 for x in values))


def line_values(m, rounding):
    return {k: m*p//100 if rounding == 'floor' else ((m*p+999)//1000)*10
            for k, p in RATIOS.items()}


def summarize(rows, m_key, rounding):
    rs = [r for r in rows if isinstance(r.get(m_key), int)]
    errors, per_rank, full = [], collections.defaultdict(list), 0
    for r in rs:
        predicted = line_values(r[m_key], rounding)
        es = [predicted[k]-r['actual_lines'][k] for k in RATIOS]
        errors.extend(es)
        full += all(e == 0 for e in es)
        for k, e in zip(RATIOS, es):
            per_rank[k].append(e)
    return dict(charts=len(rs), songs=len({r['id'] for r in rs}), all_seven_exact=full,
                all_seven_exact_pct=round(100*full/len(rs), 4) if rs else None,
                goku=stats([r[m_key]-r['actual_M'] for r in rs]),
                lines=stats(errors), per_rank={k: stats(v) for k, v in per_rank.items()})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--data', type=Path, default=Path('/home/sigaer/taiko/songs'))
    ap.add_argument('--tja-root', type=Path, default=Path('/home/sigaer/git/ESE_autosync'))
    ap.add_argument('--parser', type=Path, default=Path('/home/sigaer/taiko-bot/packages/sakura-taiko-core/core/parser/tja.py'))
    ap.add_argument('--output', type=Path, required=True)
    args = ap.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    spec = importlib.util.spec_from_file_location('scoreline_check_parser', args.parser)
    parser = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = parser
    spec.loader.exec_module(parser)
    paths = [args.data/name for name in ('song_data.json', 'song_id2tjapath.json', 'taiko_goku_onis.json', 'song_score.json')]
    fingerprints = {str(p): features.digest(p) for p in paths}
    songs = {s['id']: s for s in json.loads(paths[0].read_text()) if s.get('nijiiro_id')}
    mapping = json.loads(paths[1].read_text())
    source = json.loads(paths[2].read_text())
    wiki = {(r['id'], r['level']): r for r in json.loads(paths[3].read_text()) if r.get('id') is not None}
    rows, excluded, cache, seen = [], collections.Counter(), {}, set()
    for raw in source:
        sid, level = raw.get('id'), raw.get('level')
        if sid not in songs:
            excluded['no_nijiiro_id'] += 1
            continue
        if level not in range(1, 6) or not all(isinstance(raw.get('rating_scores', {}).get(k), int) and raw['rating_scores'][k] > 0 for k in RATIOS):
            excluded['missing_seven_lines'] += 1
            continue
        if (sid, level) in seen:
            raise ValueError(f'duplicate chart {sid}/{level}')
        seen.add((sid, level))
        r = dict(id=sid, nijiiro_id=songs[sid]['nijiiro_id'], level=level, title=raw['title'],
                 source=raw.get('match_source'), actual_M=raw['goku_score'],
                 actual_lines=raw['rating_scores'], actual_G=raw['initial_points'],
                 actual_N=raw['max_combo'], actual_R=raw.get('roll_required'), flags=[])
        w = wiki.get((sid, level))
        if w:
            r['wiki_M'] = w['goku_score']
            r['wiki_disagrees'] = w['goku_score'] != r['actual_M']
        else:
            r['wiki_disagrees'] = False
        # Diagnostics with stored component values. Not independent prediction.
        if (all(isinstance(raw.get(k), (int, float)) and raw[k] >= 0 for k in ('max_combo', 'initial_points', 'balloon_hits', 'roll_required'))
                and raw['max_combo'] > 0 and raw['initial_points'] > 0):
            r['stored_components_M'] = int(raw['max_combo']*raw['initial_points']+100*(raw['balloon_hits']+raw['roll_required']))
        relative = mapping.get(str(sid))
        path = (args.tja_root/relative).resolve() if relative else None
        if path is None or not path.is_relative_to(args.tja_root.resolve()) or not path.is_file():
            r['flags'].append('no_tja')
            rows.append(r)
            continue
        if path not in cache:
            text = features.read_tja(path)
            cache[path] = (features.extract_features(parser, text), headers(parser, text), features.digest(path))
        fs, hs, fingerprint = cache[path]
        key = features.COURSES[level-1]
        f = fs.get(key)
        if not f or key not in hs:
            r['flags'].append('no_single_course')
            rows.append(r)
            continue
        r.update(tja_path=relative, tja_sha256=fingerprint, N=f['notes_tja'], B=f['balloon_hits'],
                 R=sum(math.floor(t*20)+1 for t in f['roll_durations']),
                 roll_durations=f['roll_durations'], roll_count=len(f['roll_durations']))
        for condition, reason in ((f['branching'], 'branching_M_selected'),
                                  (f['notes_tja'] != raw['max_combo'], 'note_count_mismatch'),
                                  (bool(f['warnings']), 'parser_warning'),
                                  (f['balloon_missing'], 'balloon_missing'),
                                  (not f['balloon_breakable'], 'unbreakable_balloon'),
                                  ('9' in f['balloon_types'], 'kusudama')):
            if condition:
                r['flags'].append(reason)
        if r['N'] <= 0 or f['balloon_missing']:
            rows.append(r)
            continue
        h = hs[key]
        values = [int(v.strip()) for v in h.get('SCOREINIT', '').split(',') if v.strip().isdigit()]
        fallback = ((1000000-100*r['B']+10*r['N']-1)//(10*r['N']))*10
        # A single SCOREINIT with an active old score increment is ambiguous.
        # No comparison with target initial points is used to select a header.
        if len(values) >= 2 and values[-1] > 0:
            g, kind = values[-1], 'dual_header'
        elif (len(values) == 1 and values[0] > 0
              and (h.get('SCOREMODE') == '3' or int(h.get('SCOREDIFF') or 0) == 0)
              and 900000 <= r['N']*values[0]+100*r['B'] <= 1100000):
            g, kind = values[0], 'single_no_increment'
        else:
            g, kind = fallback, 'fallback'
        r.update(G=g, G_source=kind, scoreinit=h.get('SCOREINIT'), scorediff=h.get('SCOREDIFF'))
        r['local_M'] = r['N']*g+100*(r['B']+r['R'])
        r['fallback_M'] = r['N']*fallback+100*(r['B']+r['R'])
        if isinstance(r['actual_G'], int) and r['actual_G'] > 0:
            r['known_initial_M'] = r['N']*r['actual_G']+100*(r['B']+r['R'])
            r['G_error'] = g-r['actual_G']
        r['M_error'] = r['local_M']-r['actual_M']
        rows.append(r)
    scenarios = {name: summarize(rows, key, rounding) for name, key, rounding in (
        ('known_M_document_floor', 'actual_M', 'floor'),
        ('known_M_ceil10', 'actual_M', 'ceil10'),
        ('stored_components_document_floor', 'stored_components_M', 'floor'),
        ('local_document', 'local_M', 'floor'),
        ('local_ceil10', 'local_M', 'ceil10'),
        ('fallback_document', 'fallback_M', 'floor'),
        ('known_initial_document', 'known_initial_M', 'floor'))}
    result = dict(scope=dict(nijiiro_songs=len(songs), charts=len(rows), songs=len({r['id'] for r in rows}),
                             excluded=dict(excluded), local_charts=sum('local_M' in r for r in rows),
                             flags=dict(collections.Counter(flag for r in rows for flag in r['flags'])),
                             initial_sources=dict(collections.Counter(r.get('G_source', 'unavailable') for r in rows)),
                             wiki_disagreements=sum(r['wiki_disagrees'] for r in rows)),
                  scenarios=scenarios,
                  by_level={str(level): summarize([r for r in rows if r['level'] == level], 'local_M', 'floor') for level in range(1, 6)},
                  by_roll={key: summarize([r for r in rows if 'local_M' in r and bool(r['roll_count']) == flag], 'local_M', 'floor') for key, flag in (('yellow', True), ('no_yellow', False))},
                  clean_local=summarize([r for r in rows if not r['flags']], 'local_M', 'floor'),
                  by_initial_source={kind: summarize([r for r in rows if r.get('G_source') == kind], 'local_M', 'floor')
                                     for kind in ('dual_header', 'single_no_increment', 'fallback')},
                  initial_error=stats([r['G_error'] for r in rows if 'G_error' in r]),
                  worst=sorted([r for r in rows if 'M_error' in r], key=lambda r: abs(r['M_error']), reverse=True)[:15])
    for p in paths:
        if features.digest(p) != fingerprints[str(p)]:
            raise RuntimeError(f'input changed during run: {p.name}')
    for p, (_, _, fingerprint) in cache.items():
        if features.digest(p) != fingerprint:
            raise RuntimeError('TJA changed during run')
    (args.output/'summary.json').write_text(json.dumps(result, ensure_ascii=False, indent=2)+'\n')
    (args.output/'rows.json').write_text(json.dumps(rows, ensure_ascii=False, indent=2)+'\n')
    (args.output/'manifest.json').write_text(json.dumps(dict(inputs=fingerprints, parser_sha256=features.digest(args.parser),
        script_sha256=features.digest(Path(__file__)), feature_script_sha256=features.digest(Path(features.__file__)),
        formula_sha256=features.digest(Path(__file__).resolve().parents[2]/'难度评价线计算公式.md'),
        tja_count=len(cache), source_priority='current taiko_goku_onis.json, unique (id, level); wiki only cross-check',
        single_header_rule='SCOREMODE 3 or absent/zero SCOREDIFF, and N*G+100*B within [900000,1100000]; otherwise fallback. This is an explicit heuristic because the document leaves valid modern initial undefined.',
        branch_rule='M branch; flagged, retained in overall result; B sums active balloon events',
        roll_rule='sum(floor(duration*20)+1), parser durations rounded to 6 decimal places'), indent=2)+'\n')
    with (args.output/'charts.csv').open('w', newline='', encoding='utf-8-sig') as out:
        fields = ['id', 'nijiiro_id', 'level', 'title', 'source', 'actual_M', 'local_M', 'M_error', 'N', 'B', 'R', 'G', 'actual_G', 'G_source', 'flags', 'wiki_M', 'wiki_disagrees']
        writer = csv.DictWriter(out, fieldnames=fields)
        writer.writeheader()
        for r in rows:
            writer.writerow({k: ','.join(r[k]) if k == 'flags' else r.get(k) for k in fields})
    with (args.output/'lines.csv').open('w', newline='', encoding='utf-8-sig') as out:
        writer = csv.writer(out)
        writer.writerow(['id', 'level', 'title', 'rank', 'actual', 'document_prediction', 'document_error', 'ceil10_prediction', 'ceil10_error'])
        for r in rows:
            if 'local_M' not in r:
                continue
            original, corrected = line_values(r['local_M'], 'floor'), line_values(r['local_M'], 'ceil10')
            for k in RATIOS:
                actual = r['actual_lines'][k]
                writer.writerow([r['id'], r['level'], r['title'], k, actual, original[k], original[k]-actual, corrected[k], corrected[k]-actual])
    print(json.dumps(dict(scope=result['scope'], scenarios={k: {x:v for x,v in s.items() if x != 'per_rank'} for k,s in scenarios.items()}), ensure_ascii=False))


if __name__ == '__main__':
    main()
