#!/usr/bin/env python3
"""Describe the frozen TJA-only audit errors without refitting its rules.

Run through scripts/memory/run_qa.sh. Does not change song or TJA data.
"""
from collections import Counter
import csv
from fractions import Fraction
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
AUDIT = ROOT / 'docs/research/goku-accuracy-20261123'
INTERNAL = ROOT / 'docs/research/goku-internal-20261123/predictions.csv'
OUT = ROOT / 'docs/research/goku-tja-errors-20261123'
MODEL = 'conditional_slot_microseconds'
LEVELS = {1: '简单', 2: '普通', 3: '困难', 4: '鬼', 5: '里'}


def read_csv(path):
    with path.open(encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


def save_csv(path, rows):
    with path.open('w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def size_bin(error):
    e = abs(error)
    if e == 0:
        return '0'
    if e <= 100:
        return '1-100'
    if e <= 300:
        return '101-300'
    if e <= 1000:
        return '301-1000'
    return '>1000'


def summarize(rows):
    bad = [r for r in rows if r['G_error'] or r['I_error']]
    return dict(n=len(rows), errors=len(bad), songs_with_errors=len({r['id'] for r in bad}),
        fixed_I_error_bins=dict(Counter(size_bin(r['G_error']) for r in rows)),
        auto_I_error_bins=dict(Counter(size_bin(r['G_predicted_I_error']) for r in rows)),
        fixed_I_negative=sum(r['G_error'] < 0 for r in rows),
        fixed_I_positive=sum(r['G_error'] > 0 for r in rows),
        initial_errors=sum(bool(r['I_error']) for r in rows),
        initial_error_sizes=dict(Counter(r['I_error'] for r in bad if r['I_error'])),
        internal_evidence=dict(Counter(r['internal_evidence'] for r in bad)))


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    source = AUDIT / 'tja_predictions.csv'
    raw = read_csv(source)
    internals = {(int(r['id']), int(r['level'])): r for r in read_csv(INTERNAL)}
    raw_times = {(int(r['id']), int(r['level'])): r['T_pred'] for r in raw if r['model'] == 'raw'}
    fixed = {(int(r['id']), int(r['level'])): r for r in raw if r['model'] == 'fixed_48th_microseconds'}
    features = {}
    feature_paths = [Path('/var/tmp/taiko-goku-formula-20261123/aligned.json'),
        Path('/var/tmp/taiko-goku-bpm-20261123/eligible.json'),
        Path('/var/tmp/taiko-goku-bpm-20261123/excluded.json')]
    for p in feature_paths:
        for r in json.loads(p.read_text()):
            features[r['id'], r['level']] = r
    rows = []
    for original in raw:
        if original['model'] != MODEL:
            continue
        r = dict(original)
        for k in ['id', 'level', 'N', 'B', 'I', 'G', 'H_pred', 'I_pred', 'G_actual_I',
                  'G_predicted_I', 'I_error', 'G_error', 'G_predicted_I_error']:
            r[k] = int(r[k])
        key = r['id'], r['level']
        assert (r['G'] - r['N'] * r['I']) % 100 == 0
        r['difficulty'] = LEVELS[r['level']]
        r['H_local'] = (r['G'] - r['N'] * r['I']) // 100 - r['B']
        r['H_error'] = r['H_pred'] - r['H_local']
        assert 100 * r['H_error'] == r['G_error']
        assert r['G_predicted_I_error'] == r['G_error'] + r['N'] * r['I_error']
        r['raw_T_seconds'] = float(Fraction(raw_times[key]))
        r['T_pred_seconds'] = float(Fraction(r['T_pred']))
        ir = internals.get(key)
        r['T_internal'] = ir['internal_time_text'] if ir else ''
        r['T_pred_minus_internal_ms'] = float(1000 * (Fraction(r['T_pred']) - Fraction(ir['internal_time_text']))) if ir else ''
        r['H_internal'] = int(ir['H_pred']) if ir else ''
        r['internal_G_error'] = int(ir['G_error']) if ir else ''
        r['internal_evidence'] = ('no_internal_time' if ir is None else
            'internal_formula_matches' if int(ir['G_error']) == 0 else 'internal_formula_also_differs')
        r['fixed_48th_G_error'] = int(fixed[key]['G_error'])
        f = features.get(key, {})
        r['roll_count'] = f.get('m', '')
        r['roll_internal_bpm_change'] = f.get('roll_internal_bpm_change', '')
        r['roll_end_bpms'] = json.dumps(f.get('roll_end_bpms', []))
        r['H_local_unreachable'] = r['H_local'] % 9 == 1
        rows.append(r)
    assert len(rows) == 3162
    bad = [r for r in rows if r['G_error'] or r['I_error']]
    clean = [r for r in rows if r['local_timing_status'] == 'consistent']
    clean_bad = [r for r in bad if r['local_timing_status'] == 'consistent']
    assert len(bad) == 322 and len(clean) == 2785 and len(clean_bad) == 129
    order = lambda r: (-abs(r['G_error']), r['id'], r['level'])
    auto_order = lambda r: (-abs(r['G_predicted_I_error']), r['id'], r['level'])
    bad.sort(key=order)
    clean_bad.sort(key=order)
    save_csv(OUT / 'all_errors.csv', bad)
    save_csv(OUT / 'timing_consistent_errors.csv', clean_bad)
    save_csv(OUT / 'initial_errors.csv', sorted([r for r in bad if r['I_error']], key=auto_order))
    save_csv(OUT / 'all_errors_by_predicted_score.csv', sorted(bad, key=auto_order))
    result = dict(model=MODEL, all=summarize(rows), timing_consistent=summarize(clean),
        by_timing_status={s: summarize([r for r in rows if r['local_timing_status'] == s])
                          for s in sorted({r['local_timing_status'] for r in rows})},
        by_level={LEVELS[l]: summarize([r for r in rows if r['level'] == l]) for l in LEVELS},
        consistent_by_level={LEVELS[l]: summarize([r for r in clean if r['level'] == l]) for l in LEVELS},
        by_roll_count={label: summarize([r for r in rows if pred(r['roll_count'])]) for label, pred in
                       [('1', lambda m: m == 1), ('2-4', lambda m: isinstance(m, int) and 2 <= m <= 4),
                        ('5+', lambda m: isinstance(m, int) and m >= 5)]},
        unreachable_targets=[{k:r[k] for k in ['id','title','difficulty','H_local','G_error']} for r in bad if r['H_local_unreachable']],
        error_songs=Counter(r['title'] for r in bad).most_common(),
        consistent_error_songs=Counter(r['title'] for r in clean_bad).most_common())
    (OUT / 'summary.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    fields = ['id','difficulty','title','local_timing_status','G','G_actual_I','G_error',
              'I_error','G_predicted_I','G_predicted_I_error','H_local','H_pred',
              'raw_T_seconds','T_pred_seconds','T_internal','internal_G_error']
    def listing(label, rs, limit):
        return [label, '\t'.join(fields), *['\t'.join(str(r[k]) for k in fields) for r in rs[:limit]], '']
    lines = ['只用 TJA 的误差分布（2026-11-23）', '',
        '固定本地初值的差值 G_error=100×黄条打数误差，用于定位时长转换差异。',
        '完整流程差值 G_predicted_I_error=G_error+音符数×初值误差。全部差值=预测−本地。',
        '采用上一轮统一的 conditional_slot_microseconds 规则，未重新拟合或逐谱挑选模型。',
        '时长一致仅指上一轮 TJA 与本地时长字段的核对，不表示已与内部 rendaTime 一致。',
        '使用内部时长后命中，可将该记录在当前公式下的差异定位到 TJA→内部时长这一步；不能据此判定具体 TJA 错误。', '',
        json.dumps({k: result[k] for k in ['all','by_timing_status','by_level','consistent_by_level','by_roll_count']}, ensure_ascii=False, indent=2), '',
        *listing('全部样本：固定本地初值后绝对误差前25', bad, 25),
        *listing('时长一致子集：固定本地初值后绝对误差前30', clean_bad, 30),
        *listing('全部样本：预测初值+极线后绝对误差前20', sorted(bad, key=auto_order), 20),
        *listing('关注对照曲目（含已命中谱）', sorted([r for r in rows if r['id'] in [719,641,310,60] or
            any(s in r['title'] for s in ['Space-Time', 'くまもと'])], key=lambda r:(r['id'],r['level'])), 40),
        '无法由当前两次取整产生的目标打数：', json.dumps(result['unreachable_targets'], ensure_ascii=False), '',
        '复现：bash scripts/memory/run_qa.sh /usr/bin/python3 scripts/research/goku_tja_error_breakdown.py']
    (OUT / 'report.txt').write_text('\n'.join(lines) + '\n')
    (OUT / 'manifest.json').write_text(json.dumps(dict(
        inputs={str(p): digest(p) for p in [source, INTERNAL, *feature_paths]},
        script_sha256=digest(Path(__file__)), source_audit=str(AUDIT),
        source_targets_unchanged=True), ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({k: result[k] for k in ['all','by_timing_status','by_level','consistent_by_level','by_roll_count']}, ensure_ascii=False, indent=2))
    print('\n'.join(listing('LARGEST_ALL_FIXED_I', bad, 15)))
    print('\n'.join(listing('LARGEST_CONSISTENT_FIXED_I', clean_bad, 20)))
    print('\n'.join(listing('LARGEST_AUTO', sorted(bad, key=auto_order), 10)))
    print('REPORT', str(OUT / 'report.txt'))


if __name__ == '__main__':
    main()
