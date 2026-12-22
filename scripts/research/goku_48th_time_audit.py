#!/usr/bin/env python3
"""Compare internal durations to TJA endpoint durations without using score targets.

The supplied internal table contains total time only. A match to the sum of
per-roll 1/12-beat tails does not establish each individual roll's endpoint.
Run using scripts/memory/run_qa.sh; all business files and TJAs remain read-only.
"""
from __future__ import annotations

import argparse
import collections
import csv
from fractions import Fraction as F
import importlib.util
import json
from pathlib import Path
import shutil
import sys

from goku_formula_backtest import digest, read_tja
from goku_local_constraints import load_local, TJAS
from goku_two_stage_backtest import rational_timings, COEFFICIENTS
from goku_bpm_backtest import PARSER, temporal_features
from goku_internal_time_backtest import read_csv, save_csv, save_json, FIELDS, LEVELS

ROOT = Path(__file__).resolve().parents[2]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, default=Path('/var/tmp/taiko-goku-48th-20261123'))
    args = parser.parse_args()
    out = args.output
    out.mkdir(parents=True, exist_ok=True)
    input_path = ROOT/'国行CHN3209_曲目内部精确连打秒数.csv'
    before = digest(input_path)
    times = {}
    for source in read_csv(input_path):
        for level, field in enumerate(FIELDS, 1):
            if source[field].strip():
                key = int(source['uniqueId']), level
                if key in times:
                    raise ValueError('Duplicate internal-time key')
                times[key] = source
    rows = [r for r in load_local(out) if (r['id'],r['level']) in times]
    exact = rational_timings(rows)
    tolerance = F(1, 1000)  # 1 ms: time-pattern eligibility, not score rounding.
    details = []

    def classify(row, raw, restored, source, variant='ESE_autosync'):
        time_text = source[FIELDS[row['level']-1]]
        internal = F(time_text)
        near_raw = abs(internal-raw) <= tolerance
        near_restored = abs(internal-restored) <= tolerance
        label = ('both' if near_raw and near_restored else 'per_roll_48th' if near_restored
                 else 'raw' if near_raw else 'other')
        bpms = sorted(set(row['roll_end_bpms']))
        one_unit = 5/F(str(bpms[0])) if len(bpms)==1 else None
        whole_once = one_unit is not None and abs(internal-raw-one_unit) <= tolerance
        c = F(str(COEFFICIENTS[row['level']]))
        hit = lambda t: (9*int(t*c//1)+7)//8
        return dict(id=row['id'], code=source['id'], title=row['title'], level=row['level'],
                    difficulty=LEVELS[row['level']-1], source_variant=variant,
                    tja_path=row['tja_path'], tja_sha256=row['tja_sha256'],
                    roll_count=row['m'], end_bpms=';'.join(str(b) for b in bpms),
                    raw_tja_seconds=float(raw), exact_raw_tja_seconds=str(raw),
                    internal_time_text=time_text, difference_ms=float((internal-raw)*1000),
                    sum_48th_ms=float((restored-raw)*1000),
                    compensated_tja_seconds=float(restored), exact_compensated_tja_seconds=str(restored),
                    after_compensation_error_ms=float((restored-internal)*1000),
                    category=label, total_matches_one_48th_at_common_bpm=whole_once,
                    H_raw=hit(raw), H_compensated=hit(restored), H_internal=hit(internal),
                    compensated_H_matches_internal=hit(restored)==hit(internal))

    for row, (raw, restored) in zip(rows, exact):
        details.append(classify(row, raw, restored, times[row['id'], row['level']]))
    pattern = [r for r in details if r['category']=='per_roll_48th']
    single = [r for r in pattern if r['roll_count']==1]
    whole_once_multi = [r for r in details if r['roll_count']>1 and r['total_matches_one_48th_at_common_bpm']]
    # The user-provided alternate Yozakura chart is separate evidence, not a
    # silent replacement of the prior ESE input or a new independent chart.
    extra_path = ROOT/'夜桜謝肉祭.tja'
    extra = None
    if extra_path.exists():
        spec = importlib.util.spec_from_file_location('tail_audit_tja', PARSER)
        p = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = p
        spec.loader.exec_module(p)
        events = temporal_features(p, read_tja(extra_path))['ura']['detailed_rolls']
        row = dict(id=60, level=5, title='夜桜謝肉祭(裏譜面)', tja_path=str(extra_path),
                   tja_sha256=digest(extra_path), m=len(events),
                   raw_T=sum(q['duration'] for q in events),
                   roll_end_bpms=[q['end_bpm'] for q in events])
        raw, restored = rational_timings([row])[0]
        extra = classify(row, raw, restored, times[60,5], 'user_supplied_alternate')
        if digest(extra_path)!=row['tja_sha256']:
            raise ValueError('Alternate TJA changed')
    summary = dict(compared_charts=len(details), tolerance_ms=1,
                   categories=dict(collections.Counter(r['category'] for r in details)),
                   per_roll_48th_songs=len({r['id'] for r in pattern}),
                   per_roll_48th_single_roll=len(single),
                   per_roll_48th_multiple_roll=len(pattern)-len(single),
                   per_roll_48th_by_level=dict(collections.Counter(r['difficulty'] for r in pattern)),
                   per_roll_48th_H_matches=sum(r['compensated_H_matches_internal'] for r in pattern),
                   whole_chart_one_48th_multiple_roll_count=len(whole_once_multi),
                   whole_chart_one_48th_multiple_roll=whole_once_multi,
                   tighter_time_thresholds_ms={str(ms):sum(abs(r['after_compensation_error_ms'])<=ms for r in pattern)
                                              for ms in [.001,.01,.1,1]},
                   supplied_yozakura=extra)
    save_json(out/'summary.json', summary)
    save_csv(out/'all_comparisons.csv', details)
    save_csv(out/'per_roll_48th.csv', sorted(pattern, key=lambda r:(r['id'],r['level'])))
    save_csv(out/'single_roll_48th.csv', sorted(single, key=lambda r:(r['id'],r['level'])))
    save_csv(out/'whole_chart_one_48th_multiple_roll.csv', whole_once_multi)
    save_csv(out/'no_compensation.csv', [r for r in details if r['category']=='raw'])
    save_json(out/'supplied_yozakura.json', extra)
    examples = [r for r in single if r['level']>=4 and r['compensated_H_matches_internal']]
    selected_ids = {1,310,518,1165}
    anchors = [r for r in pattern if r['id'] in selected_ids and r['level']>=4]
    if digest(input_path)!=before:
        raise ValueError('CSV changed')
    save_json(out/'manifest.json', dict(input=str(input_path), input_sha256=before,
        script_sha256=digest(Path(__file__)), threshold_seconds=str(tolerance),
        selection='Prior structurally valid yellow charts with internal times; no score-target filtering.',
        caveat='Total-time resemblance only. Does not establish a per-event endpoint rule or exact game float reconstruction.'))
    lines = ['内部连打时长与 TJA 的 48 分音差异（2026-11-23）', '',
             '一拍按四分音符计，48分音符=1/12拍，时长=5/BPM秒。',
             '对每段黄条按结束处 BPM 求和；本分析比较时长本身，不以分数是否命中挑选谱面。',
             '主比较沿用 ESE_autosync 谱面；用户另给的夜桜謝肉祭.tja 单独列出，不混作第二张独立谱面。', '',
             f"可比较 {len(details)} 张；允许总时长误差不超过1ms。",
             f"总时长接近‘每段加一个48分音’：{len(pattern)} 张，涉及 {summary['per_roll_48th_songs']} 首。",
             f"其中只有一段黄条：{len(single)} 张；多段黄条：{len(pattern)-len(single)} 张。",
             f"分难度：{json.dumps(summary['per_roll_48th_by_level'],ensure_ascii=False)}。",
             f"更严格误差阈值下的张数：{json.dumps(summary['tighter_time_thresholds_ms'],ensure_ascii=False)}。", '',
             '一段黄条的具体例子（前20张鬼/里，补偿后打数也与内部值一致）']
    for r in examples[:20]:
        lines.append(f"{r['title']} / {r['difficulty']}：BPM={r['end_bpms']}，原始={r['raw_tja_seconds']:.12f}s，"
                     f"内部={r['internal_time_text']}s，应补={r['sum_48th_ms']:.9f}ms，补后与内部差={r['after_compensation_error_ms']:+.9f}ms。")
    lines += ['', '此前重点谱面的总量模式']
    for r in anchors+([extra] if extra else []):
        lines.append(f"{r['title']} / {r['difficulty']} / {r['source_variant']}：{r['roll_count']}段，"
                     f"原始={r['raw_tja_seconds']:.12f}s，内部={r['internal_time_text']}s，"
                     f"补偿和={r['sum_48th_ms']:.9f}ms，补后与内部差={r['after_compensation_error_ms']:+.9f}ms。")
    lines += ['', '多段谱面但整张总时长仅差一个48分音（仅限所有结束BPM相同的候选）']
    for r in whole_once_multi:
        lines.append(f"{r['title']} / {r['difficulty']}：{r['roll_count']}段，BPM={r['end_bpms']}，差={r['difference_ms']:.9f}ms。")
    lines += ['', '解释边界',
             '内部表只有总时长。多段曲吻合补偿总和，不证明每一段都少了一个48分音；需要逐段内部时长定位。',
             f"{len(pattern)} 张时间近似吻合中，{summary['per_roll_48th_H_matches']} 张补偿后打数也吻合，其余仍受取整边界等影响。",
             '尤其不要把1.999998秒换成理想2秒；总时长相差几微秒也可能改变floor。',
             '完整名单含谱面路径与SHA256；此结果不授权修改TJA。', '',
             '复现：bash scripts/memory/run_qa.sh /usr/bin/python3 scripts/research/goku_48th_time_audit.py']
    (out/'report.txt').write_text('\n'.join(lines)+'\n')
    dest = ROOT/'docs/research/goku-48th-20261123'
    dest.mkdir(parents=True, exist_ok=True)
    dest.chmod(0o755)
    for name in ['summary.json','all_comparisons.csv','per_roll_48th.csv','single_roll_48th.csv',
                 'whole_chart_one_48th_multiple_roll.csv','no_compensation.csv',
                 'supplied_yozakura.json','manifest.json','report.txt']:
        target = dest/name
        shutil.copyfile(out/name, target)
        target.chmod(0o644)
    print(json.dumps(summary, ensure_ascii=False, indent=2), flush=True)
    print('single_roll_examples', json.dumps(examples[:20], ensure_ascii=False), flush=True)
    print('anchors', json.dumps(anchors, ensure_ascii=False), flush=True)


if __name__=='__main__':
    main()
