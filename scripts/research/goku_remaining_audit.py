#!/usr/bin/env python3
"""Inventory remaining two-stage-rule discrepancies after user-confirmed corrections.

Run through scripts/memory/run_qa.sh. Business score files and TJAs are read-only;
explicit corrections are applied to research targets and recorded in the output.
"""
from __future__ import annotations

import argparse
import collections
import csv
from fractions import Fraction
import json
from pathlib import Path
import shutil

import numpy as np

from goku_formula_backtest import digest
from goku_local_constraints import DATA, load_local
from goku_bpm_backtest import arrays, save_json
from goku_two_stage_backtest import COEFFICIENTS, rational_timings, results, two_stage

ROOT = Path(__file__).resolve().parents[2]
LEVELS = {1: '简单', 2: '普通', 3: '困难', 4: '鬼', 5: '里鬼'}
CATEGORIES = {
    'match': '直接吻合',
    'unreachable': '公式无法产生目标打数',
    'exclusive_boundary': '恰在取整上边界，需原始浮点时长',
    'other_timing': '其他时长或记录差异待核查',
}


def minimum_initial(n, b, h):
    return 10 * (-(-(1_000_000 - 100 * (b + h)) // (10 * n)))


def write_csv(path, rows):
    if not rows:
        path.write_text('', encoding='utf-8-sig')
        return
    with path.open('w', encoding='utf-8-sig', newline='') as file:
        writer = csv.DictWriter(file, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, default=Path('/var/tmp/taiko-goku-remaining-20261123'))
    args = parser.parse_args()
    out = args.output
    out.mkdir(parents=True, exist_ok=True)
    source = DATA / 'taiko_goku_onis.json'
    before = digest(source)
    rows = load_local(out)

    # Explicitly confirmed by the user, not selected to improve formula accuracy.
    corrected = [r for r in rows if (r['id'], r['level']) == (310, 4)]
    if len(corrected) != 1:
        raise ValueError('Expected exactly one noshou Oni target')
    row = corrected[0]
    if row['G'] not in (1005640, 1005740):
        raise ValueError('Unexpected noshou target: recheck correction provenance')
    correction = dict(id=310, level=4, title=row['title'], source_G=row['G'],
                      corrected_G=1005740, reason='User confirmed local record error on 2026-11-23',
                      scope='Research target override only; business source files unchanged')
    row['G'] = 1005740
    row['H_target'] = (row['G'] - row['N'] * row['I']) / 100 - row['B']
    if row['H_target'] != 95:
        raise ValueError('Confirmed correction inconsistent with N/I/B')

    a = arrays(rows)
    primary = np.array([r['local_timing_status'] == 'consistent' for r in rows])
    c = np.array([COEFFICIENTS[r['level']] for r in rows])
    exact = rational_timings(rows)
    k_exact = np.array([int(t[1] * Fraction(str(c[i])) // 1) for i, t in enumerate(exact)])
    h_exact = (9 * k_exact + 7) // 8
    h_float, _ = two_stage(np.array([r['nominal_T'] for r in rows]), c)
    models = {name: dict(primary=results(a, p, primary), test=results(a, p, primary & a['test']))
              for name, p in [('restored_tail_rational', h_exact), ('restored_tail_float64', h_float)]}
    detail = []
    for i, r in enumerate(rows):
        n, b, initial, target = (int(r[key]) for key in ['N', 'B', 'I', 'G'])
        h = int(r['H_target'])
        if h != r['H_target']:
            raise ValueError('Noninteger target budget')
        predicted = int(h_exact[i])
        d = exact[i][1]
        possible = h % 9 != 1
        lower = upper = change = None
        if possible:
            needed_k = 8 * h // 9
            cc = Fraction(str(c[i]))
            lower, upper = Fraction(needed_k) / cc, Fraction(needed_k + 1) / cc
            change = lower - d if d < lower else upper - d if d >= upper else Fraction(0)
        if predicted == h:
            category = 'match'
        elif not possible:
            category = 'unreachable'
        elif d == upper:
            category = 'exclusive_boundary'
        else:
            category = 'other_timing'
        estimated_initial = minimum_initial(n, b, predicted)
        detail.append(dict(
            id=r['id'], level=r['level'], difficulty=LEVELS[r['level']], title=r['title'],
            primary=bool(primary[i]), category=category, category_label=CATEGORIES[category],
            N=n, B=b, actual_I=initial, actual_G=target, target_H=h,
            predicted_H=predicted, H_error=predicted-h,
            predicted_G_actual_I=n*initial+100*(b+predicted),
            G_error_actual_I=100*(predicted-h), predicted_I=estimated_initial,
            I_error=estimated_initial-initial,
            minimum_I_given_observed_bonus=minimum_initial(n, b, h),
            actual_I_minus_observed_minimum=initial-minimum_initial(n, b, h),
            exact_restored_seconds=str(d), restored_seconds=float(d),
            required_seconds_lower=None if lower is None else float(lower),
            required_seconds_upper_exclusive=None if upper is None else float(upper),
            minimum_change_ms=None if change is None else float(change*1000),
            change_is_strict_at_upper=bool(upper is not None and d >= upper),
            float64_predicted_H=int(h_float[i]), split=r['split'], tja_path=r['tja_path']))
    main_rows = [r for r in detail if r['primary']]
    remaining = [r for r in main_rows if r['category'] != 'match']
    other = sorted([r for r in remaining if r['category'] == 'other_timing'],
                   key=lambda r: abs(r['minimum_change_ms']), reverse=True)
    initial_errors = [r for r in main_rows if r['I_error']]
    inverse_errors = [r for r in main_rows if r['actual_I_minus_observed_minimum']]
    counts = dict(collections.Counter(r['category'] for r in main_rows))
    summary = dict(primary_n=len(main_rows), excluded_timing_n=len(rows)-len(main_rows),
                   remaining_n=len(remaining), categories=counts,
                   initial_errors_rational=len(initial_errors),
                   initial_errors_float64=models['restored_tail_float64']['primary']['I']['n']-models['restored_tail_float64']['primary']['I']['exact'],
                   initial_inverse_inconsistencies=len(inverse_errors),
                   other_timing_abs_change_within_ms={str(ms):sum(abs(r['minimum_change_ms']) <= ms for r in other)
                                                    for ms in [.001, .01, .1, 1, 10, 20, 50, 100]},
                   corrected_noshou=next(r for r in main_rows if (r['id'], r['level']) == (310, 4)))
    # Inversion checks minimal-I separately; no independently predicted yellow budget.
    canonical = json.loads(source.read_text())
    linda = []
    for r in canonical:
        if r.get('id') != 245:
            continue
        n, initial, score = r['max_combo'], r['initial_points'], r['goku_score']
        bonus = score-n*initial
        minimum = 10*(-(-(1_000_000-bonus)//(10*n)))
        linda.append(dict(title=r['title'], level=r['level'], actual_I=initial,
                          minimum_I_given_observed_bonus=minimum, difference=initial-minimum))
    save_json(out/'summary.json', summary)
    save_json(out/'models.json', models)
    save_json(out/'confirmed_corrections.json', [correction])
    save_json(out/'initial_inverse_diagnostics.json', dict(primary=inverse_errors, linda=linda))
    write_csv(out/'all_predictions.csv', detail)
    write_csv(out/'remaining.csv', remaining)
    write_csv(out/'initial_errors.csv', initial_errors)
    for category in ['unreachable', 'exclusive_boundary', 'other_timing']:
        write_csv(out/(category+'.csv'), [r for r in (other if category == 'other_timing' else remaining) if r['category'] == category])
    if digest(source) != before:
        raise ValueError('Canonical source changed during audit')
    save_json(out/'manifest.json', dict(source=str(source), source_sha256=before,
        script_sha256=digest(Path(__file__)), corrections=[correction],
        note='Same structural/timing selection as previous work; no target-residual exclusions. Exact TJA timing is not the original game binary float.'))

    lines = ['极线公式剩余差异清单（2026-11-23，已纳入用户确认更正）', '',
             '脳漿炸裂ガール 鬼：研究目标由 1005640 更正为 1005740，黄条预算由 94 更正为 95。',
             '更正依据是用户核验，不是按公式自动改值；本轮未写回业务数据文件。',
             '既有报告为更正前快照；本清单和 confirmed_corrections.json 为更正后的结果。', '',
             '公式：k=floor(c*D)，H=ceil(9*k/8)，G=N*I+100*(B+H)。',
             'D=Σ(TJA黄条时长+5/结束BPM)，c=6、7.5、10、15、15。',
             'I_min=10*ceil((1000000-100*(B+H))/(10*N))。',
             '本次按精确有理数计算 TJA 逻辑时长，消除分析程序自身的累加误差；',
             '这不等于游戏原始统计字段，不能用理想值替换实际保存的微秒级浮点数。', '',
             f"主集 {len(main_rows)} 张有黄条谱面；另 {len(rows)-len(main_rows)} 张本地时长不一致谱面继续跳过。"]
    for name, model in models.items():
        p = model['primary']
        lines.append(f"{name}：使用实际初值的极线命中 {p['G_actual_I']['exact']}/{len(main_rows)}；预测初值命中 {p['I']['exact']}/{len(main_rows)}。")
    lines += ['', '按精确 TJA 时长分类（互斥）']
    lines += [f'{CATEGORIES[key]}：{counts.get(key, 0)} 张。' for key in CATEGORIES]
    lines += ['', '数学不可达：固定本地 N/I/B/G 时，无论怎样改 D 都不能吻合。',
              '因为 ceil(9*k/8) 不会产生模 9 余 1 的整数；需要核查记录或公式适用版本。']
    for r in remaining:
        if r['category'] == 'unreachable':
            lines.append(f"{r['title']} / {r['difficulty']}：N={r['N']}，I={r['actual_I']}，B={r['B']}，G={r['actual_G']}，目标 H={r['target_H']}，TJA 预测 H={r['predicted_H']}。")
    lines += ['', '边界类：所需时长区间上限是开区间，逻辑时长恰好等于该上限。',
              '原始浮点数略小即可解释；目前只是候选原因，未把这些记录计作命中。',
              'てんぢく2000 是已有原始字段旁证的一例：2 秒与 1.999998 秒会差 1 打。', '',
              '其他差异：按达到所需时长区间至少需变动的毫秒数排序；上限处仍须严格越过。',
              '这些区间由目标反推，仅供核查，不能作为预测，更不能据此自动改谱面。']
    for r in other[:15]:
        lines.append(f"{r['title']} / {r['difficulty']}：H={r['target_H']}，预测={r['predicted_H']}，G误差={r['G_error_actual_I']:+}，时长至少变动 {r['minimum_change_ms']:+.6f} ms。")
    lines += ['', '其他差异中，目标区间距当前时长的绝对值不超过阈值的累计张数：',
              json.dumps(summary['other_timing_abs_change_within_ms'], ensure_ascii=False), '',
              f'预测初值尚不吻合 {len(initial_errors)} 张：']
    for r in initial_errors:
        lines.append(f"{r['title']} / {r['difficulty']}：实际 I={r['actual_I']}，预测 I={r['predicted_I']}；目标 H={r['target_H']}，预测 H={r['predicted_H']}；代入已观测附加分的最小初值={r['minimum_I_given_observed_bonus']}。")
    lines += [f'主集代入已观测附加分后，仍违反最小初值假设的记录：{len(inverse_errors)} 张。',
              '这个逆向检查只检验初值约束，不证明黄条数已经可以预测。', '',
              '主集之外的已知初值例外：リンダリンダ（linda），简单、普通、鬼实际高 10 分。']
    for r in linda:
        lines.append(f"{LEVELS[r['level']]}：实际 {r['actual_I']}，代入已观测附加分的最小值 {r['minimum_I_given_observed_bonus']}，差 {r['difference']:+}。")
    lines += ['', '前轮无黄条主分析的 148 张完全精度谱、204 张纯可击破气球谱全部吻合；本轮未混入有黄条分母。',
              '分歧、不可击破气球、くすだま、物量不符等原有结构排除仍不作“已验证覆盖”的声明。', '',
              '优先补充：六条不可达记录的同版本 N/I/B/G；其余残差曲的原始 musicinfo 总时长字段（保留原始精度），',
              '及同版本音符数、单音良分、气球总打数、shinutiScore。不要仅提供四舍五入的 Wiki 秒速。', '',
              '完整明细：remaining.csv；各类别 CSV；initial_errors.csv；models.json。',
              '复现：bash scripts/memory/run_qa.sh /usr/bin/python3 scripts/research/goku_remaining_audit.py']
    (out/'report.txt').write_text('\n'.join(lines)+'\n')
    destination = ROOT/'docs/research/goku-remaining-20261123'
    destination.mkdir(parents=True, exist_ok=True)
    destination.chmod(0o755)
    for path in out.iterdir():
        if path.is_file():
            target = destination/path.name
            shutil.copyfile(path, target)
            target.chmod(0o644)
    print(json.dumps(summary, ensure_ascii=False), flush=True)
    print(json.dumps({name: {'G_exact': m['primary']['G_actual_I']['exact'], 'I_exact': m['primary']['I']['exact']}
                      for name, m in models.items()}, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
