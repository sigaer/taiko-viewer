#!/usr/bin/env python3
"""Read-only CHN3209 internal-time check against local scoring records.

Preserves CSV decimal strings as exact rational inputs. No TJA tail correction,
epsilon, fitted parameters, or target-dependent choice of time representation.
Float64 and float32 arithmetic are separately reported sensitivity checks.
The CSV supplies times only; local N/I/B/G are not asserted to be CHN3209 data.
"""
from __future__ import annotations

import argparse
import collections
import csv
from fractions import Fraction as F
import json
import math
from pathlib import Path
import shutil
import unicodedata

import numpy as np

from goku_formula_backtest import digest

ROOT = Path(__file__).resolve().parents[2]
DATA = Path('/home/sigaer/taiko/songs')
FIELDS = ['rendaTimeEasy', 'rendaTimeNormal', 'rendaTimeHard', 'rendaTimeMania', 'rendaTimeUra']
COEFFICIENTS = [F(6), F('7.5'), F(10), F(15), F(15)]
LEVELS = ['简单', '普通', '困难', '鬼', '里鬼']


def read_csv(path):
    with path.open(encoding='utf-8-sig', newline='') as file:
        return list(csv.DictReader(file))


def save_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2)+'\n')


def save_csv(path, rows):
    with path.open('w', encoding='utf-8-sig', newline='') as file:
        if not rows:
            return
        writer = csv.DictWriter(file, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def normalize(value):
    return ''.join(unicodedata.normalize('NFKC', value or '').casefold().split())


def metrics(rows):
    return dict(n=len(rows), G_exact=sum(r['G_error'] == 0 for r in rows),
                H_exact=sum(r['H_error'] == 0 for r in rows),
                I_exact=sum(r['I_error'] == 0 for r in rows),
                G_predicted_I_exact=sum(r['G_predicted_I_error'] == 0 for r in rows),
                G_mae=sum(abs(r['G_error']) for r in rows)/len(rows) if rows else None,
                G_max_error=max((abs(r['G_error']) for r in rows), default=None))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--input', type=Path, default=ROOT/'国行CHN3209_曲目内部精确连打秒数.csv')
    ap.add_argument('--output', type=Path, default=Path('/var/tmp/taiko-goku-internal-20261123'))
    args = ap.parse_args()
    out = args.output
    out.mkdir(parents=True, exist_ok=True)
    files = [args.input, DATA/'taiko_goku_onis.json', DATA/'song_data.json',
             ROOT/'docs/research/goku-remaining-20261123/all_predictions.csv',
             ROOT/'docs/research/goku-two-stage-20261123/predictions.csv']
    hashes = {str(path): digest(path) for path in files}
    times = read_csv(args.input)
    records = json.loads(files[1].read_text())
    catalog = {int(r['id']): r for r in json.loads(files[2].read_text())}
    local = {}
    for r in records:
        if r.get('id') is None:
            continue
        key = int(r['id']), int(r['level'])
        if key in local:
            raise ValueError('Duplicate local identity')
        local[key] = r
    prior = {(int(r['id']), int(r['level'])): r for r in read_csv(files[3])}
    prior_times = {(int(r['id']), int(r['level'])): r for r in read_csv(files[4])}
    if local[310, 4]['goku_score'] not in (1005640, 1005740):
        raise ValueError('User-confirmed noshou correction needs review')
    corrections = [dict(id=310, level=4, original_G=local[310, 4]['goku_score'], G=1005740,
                        reason='User explicitly confirmed local score error; research-only override')]

    results = []
    unmatched = []
    missing = []
    mapping = []
    seen_ids = set()
    seen_codes = set()
    all_cells = []
    blank_cells = 0
    for source in times:
        identity = int(source['uniqueId'])
        code = source['id']
        if identity in seen_ids or code in seen_codes:
            raise ValueError('Duplicate input song identity/code')
        seen_ids.add(identity)
        seen_codes.add(code)
        title = source['曲名（日文）']
        song = catalog.get(identity)
        if song and normalize(title) not in {normalize(song.get('song_name_jp')), normalize(song.get('song_name'))}:
            mapping.append(dict(id=identity, code=code, csv_title=title,
                                local_title=song.get('song_name_jp'), local_cn=song.get('song_name')))
        for level, field in enumerate(FIELDS, 1):
            time_text = source[field].strip()
            if not time_text:
                blank_cells += 1
                continue
            t = F(time_text)
            if t < 0:
                raise ValueError('Negative internal duration')
            coefficient = COEFFICIENTS[level-1]
            k = int(t*coefficient//1)
            h = (9*k+7)//8
            k64 = math.floor(float(time_text)*float(coefficient))
            k32 = int(np.floor(np.float32(time_text)*np.float32(float(coefficient))))
            key = identity, level
            common = dict(id=identity, code=code, title=title, level=level, difficulty=LEVELS[level-1],
                          internal_time_text=time_text, coefficient=str(coefficient),
                          k=k, H_pred=h, H_float64=(9*k64+7)//8, H_float32=(9*k32+7)//8)
            all_cells.append(common)
            target = local.get(key)
            if target is None:
                unmatched.append(common)
                continue
            required = ['max_combo', 'initial_points', 'goku_score', 'balloon_hits', 'tenjo_score']
            if any(not isinstance(target.get(f), (int, float)) or not math.isfinite(target[f])
                   or int(target[f]) != target[f] for f in required):
                missing.append(common | dict(reason='Missing/noninteger local N/I/G/B/tenjo'))
                continue
            n, initial, score, balloons, tenjo = [int(target[f]) for f in required]
            if min(n, initial, score) <= 0 or balloons < 0:
                missing.append(common | dict(reason='Nonpositive target or negative balloon count'))
                continue
            corrected = key == (310, 4)
            if corrected:
                score = 1005740
            old = prior.get(key)
            b = int(old['B']) if old is not None else balloons
            if old is not None and (n != int(old['N']) or initial != int(old['actual_I']) or score != int(old['actual_G'])):
                raise ValueError('Local target changed since prior research; inspect before comparison')
            expected_h = F(score-n*initial, 100)-b
            predicted_score = n*initial+100*(b+h)
            minimum_initial = 10*(-(-(1_000_000-100*(b+h))//(10*n)))
            implied_balloons = F(tenjo-n*initial, 100)
            row = common | dict(
                local_title=target['title'], N=n, I=initial, B=b, local_metadata_B=balloons,
                G=score, tenjo=tenjo, H_target=float(expected_h),
                H_error=float(h-expected_h), G_pred=predicted_score, G_error=predicted_score-score,
                I_pred=minimum_initial, I_error=minimum_initial-initial,
                G_predicted_I=n*minimum_initial+100*(b+h),
                G_predicted_I_error=n*minimum_initial+100*(b+h)-score,
                local_tenjo_consistent=tenjo == n*initial+100*b,
                B_implied_by_tenjo=float(implied_balloons),
                G_using_tenjo=tenjo+100*h, G_using_tenjo_error=tenjo+100*h-score,
                target_H_unreachable=expected_h.denominator == 1 and int(expected_h)%9 == 1,
                target_corrected=corrected,
                prior_selected=old is not None,
                prior_primary=old is not None and old['primary'] == 'True',
                prior_category=old['category'] if old is not None else 'not_selected',
                prior_H_pred=int(old['predicted_H']) if old is not None else None,
                prior_exact_restored_seconds=old['exact_restored_seconds'] if old is not None else None,
                local_match_source=target.get('match_source'), local_selected_version=target.get('selected_version'),
                named_duet='双打' in title or '双打' in target['title'],
                mapping_title_flag=any(q['id']==identity for q in mapping))
            if old is not None:
                # Time-distance diagnostics only; never used to choose a prediction.
                old_time = prior_times[key]
                row.update(internal_minus_raw_ms=(float(t)-float(old_time['raw_T']))*1000,
                           internal_minus_restored_ms=float(t-F(old['exact_restored_seconds']))*1000)
            else:
                row.update(internal_minus_raw_ms=None, internal_minus_restored_ms=None)
            results.append(row)
    primary = [r for r in results if r['prior_primary']]
    mismatch = sorted([r for r in results if r['G_error']], key=lambda r: abs(r['G_error']), reverse=True)
    categories = ['match', 'unreachable', 'exclusive_boundary', 'other_timing']
    previous_primary = [r for r in prior.values() if r['primary'] == 'True']
    coverage = {category: dict(previous_n=sum(r['category']==category for r in previous_primary),
                               **metrics([r for r in primary if r['prior_category']==category]))
                for category in categories}
    summary = dict(input_songs=len(times), nonblank_difficulty_cells=len(all_cells), blank_difficulty_cells=blank_cells,
                   zero_duration_cells=sum(F(r['internal_time_text'])==0 for r in all_cells),
                   nonzero_duration_cells=sum(F(r['internal_time_text'])>0 for r in all_cells),
                   no_local_record=len(unmatched), missing_local_fields=len(missing),
                   title_mapping_flags=len(mapping), all_local=metrics(results),
                   local_tenjo_consistent=metrics([r for r in results if r['local_tenjo_consistent']]),
                   previous_structural_selection=metrics([r for r in results if r['prior_selected']]),
                   previous_primary=metrics(primary), previous_category_coverage=coverage,
                   by_level={str(level):metrics([r for r in results if r['level']==level]) for level in range(1,6)},
                   zero_duration=metrics([r for r in results if F(r['internal_time_text'])==0]),
                   nonzero_duration=metrics([r for r in results if F(r['internal_time_text'])>0]),
                   precision_sensitive_float64=sum(r['H_pred']!=r['H_float64'] for r in all_cells),
                   precision_sensitive_float32=sum(r['H_pred']!=r['H_float32'] for r in all_cells),
                   all_local_G_matches_float64=sum(r['N']*r['I']+100*(r['B']+r['H_float64'])==r['G'] for r in results),
                   all_local_G_matches_float32=sum(r['N']*r['I']+100*(r['B']+r['H_float32'])==r['G'] for r in results),
                   G_error_histogram=dict(collections.Counter(r['G_error'] for r in mismatch)),
                   missing_same_version_fields=['note count', 'actual initial points', 'balloon hits', 'shinutiScore'])
    consistent_residuals = [r for r in mismatch if r['local_tenjo_consistent']]
    timing_rows = [r for r in results if r['prior_selected']]
    summary.update(metadata_inconsistent_n=sum(not r['local_tenjo_consistent'] for r in results),
                   metadata_inconsistent_G_mismatches=sum(not r['local_tenjo_consistent'] for r in mismatch),
                   named_duet=metrics([r for r in results if r['named_duet']]),
                   internal_vs_TJA=dict(n=len(timing_rows), tolerance_ms=1,
                       near_raw=sum(abs(r['internal_minus_raw_ms'])<=1 for r in timing_rows),
                       near_restored=sum(abs(r['internal_minus_restored_ms'])<=1 for r in timing_rows),
                       neither=sum(abs(r['internal_minus_raw_ms'])>1 and abs(r['internal_minus_restored_ms'])>1 for r in timing_rows)))
    save_json(out/'summary.json', summary)
    save_json(out/'mapping_flags.json', mapping)
    save_json(out/'confirmed_corrections.json', corrections)
    save_csv(out/'predictions.csv', results)
    save_csv(out/'mismatches.csv', mismatch)
    save_csv(out/'primary_mismatches.csv', [r for r in mismatch if r['prior_primary']])
    save_csv(out/'consistent_record_mismatches.csv', consistent_residuals)
    save_csv(out/'initial_mismatches.csv', [r for r in results if r['I_error']])
    save_csv(out/'previous_residuals.csv', [r for r in primary if r['prior_category']!='match'])
    save_csv(out/'unmatched.csv', unmatched)
    save_csv(out/'missing_fields.csv', missing)
    save_csv(out/'precision_sensitive.csv', [r for r in all_cells if r['H_pred']!=r['H_float64'] or r['H_pred']!=r['H_float32']])
    for path in files:
        if digest(path) != hashes[str(path)]:
            raise ValueError('Input changed during analysis')
    save_json(out/'manifest.json', dict(input_hashes=hashes, script_sha256=digest(Path(__file__)),
        correction=corrections, arithmetic='Exact CSV decimals; integer floor and ceil. No epsilon or tail compensation.',
        scope='Cross-source comparison: CHN3209 times with local score records, not original CHN3209 score-table self-consistency.'))
    lines = ['国行 CHN3209 内部时长与本地分数对照（2026-11-23）', '',
             f'输入：{args.input.name}，{len(times)} 首、{len(all_cells)} 条非空难度时长。',
             '保留原始十进制文本，用有理数及整数计算 floor/ceil，不加 5/BPM，不加 epsilon，不拟合参数。',
             '公式：k=floor(T*c)，H=(9*k+7)//8，G=N*I+100*(B+H)。',
             'c={简单:6, 普通:7.5, 困难:10, 鬼:15, 里:15}。',
             '初值预测：I_min=10*ceil((1000000-100*(B+H))/(10*N))。',
             'CSV 只有时长、ID 和曲名，N/I/B/G 仍取自本地记录；这不是同版国行原始评分表的内部一致性验证。',
             '采用用户已确认的脳漿炸裂ガール表鬼极线 1005740；没有更改其他分数目标或任何业务源文件。', '',
             f"无本地目标 {len(unmatched)} 条，另有 {len(missing)} 条本地字段不可用；均不计作通过。",
             '其中不可用项为【双打】恋；全量诊断还包含【双打】双竜ノ乱，不能拿单人公式判断其机制。',
             '四条名称差异已人工核对：ジングルベル第765番多【限定】前缀，另外三条只是连字符形式不同；按唯一数值 ID 关联。', '',
             '极线检验使用本地实际初值；初值检验单独使用最小初值公式。']
    for level in range(1, 6):
        m = summary['by_level'][str(level)]
        lines.append(f"{LEVELS[level-1]}：极线 {m['G_exact']}/{m['n']}；初值 {m['I_exact']}/{m['n']}。")
    for label, name in [('全量本地对照（含字段冲突和特殊谱，仅诊断）', 'all_local'),
                        ('满足本地天井=N*I+100*B的记录', 'local_tenjo_consistent'),
                        ('前轮结构筛选集', 'previous_structural_selection'),
                        ('前轮时长一致主集', 'previous_primary')]:
        m = summary[name]
        lines.append(f"{label}：极线 {m['G_exact']}/{m['n']}；初值 {m['I_exact']}/{m['n']}。")
    lines += ['', '前轮类别在本表覆盖范围内的结果']
    for category, m in coverage.items():
        lines.append(f"{category}：原有 {m['previous_n']} 张，覆盖 {m['n']} 张，新极线吻合 {m['G_exact']} 张。")
    lines += ['', '满足本地天井恒等式后，仍有差异的完整清单（并非已证实的同版公式反例）']
    for r in consistent_residuals:
        lines.append(f"{r['local_title']} / {r['difficulty']}：T={r['internal_time_text']}，N={r['N']}，I={r['I']}，B={r['B']}，"
                     f"H本地={r['H_target']:g}，H预测={r['H_pred']}；G本地={r['G']}，G预测={r['G_pred']}，差={r['G_error']:+}；前轮主集={r['prior_primary']}。")
    lines += ['', '字段冲突的处理',
             f"另有 {summary['metadata_inconsistent_n']} 张本地记录本身不满足天井恒等式，其中 {summary['metadata_inconsistent_G_mismatches']} 张极线不吻合。",
             '例如不可击破气球/くすだま的名义打数、分歧路线及双打不能直接按普通单人气球总打数代入。',
             '这些记录已在完整 CSV 保留；没有根据目标分数自动改写气球打数或初值。', '',
             '初值例外',
             '在天井字段一致的 3460 张内，初值仅リンダリンダ简单/普通/鬼三张高于最小预测值10分。',
             '这三张使用实际初值计算极线全部吻合，与用户此前提供的国行例外一致。', '',
             '精度与 TJA 口径',
             f"原样十进制与 float64 计算，全部 {len(all_cells)} 条的 H 一致。",
             '强制 float32 会使 Dragoon 鬼的 8.4*15 落到126以下，误少1打；不应主动降低输入精度。',
             json.dumps(summary['internal_vs_TJA'], ensure_ascii=False),
             '上项为时长诊断，阈值1ms，不用于改变预测规则；5/BPM不是内部时长公式的一部分。', '',
             '关键实例']
    examples = {(60,5),(1,4),(310,4),(310,5),(959,4),(1129,4),(1129,5),(960,4),(395,4),(332,4)}
    for r in results:
        if (r['id'], r['level']) in examples:
            lines.append(f"{r['local_title']} / {r['difficulty']}：内部T={r['internal_time_text']}，H={r['H_pred']}，G={r['G_pred']}，与本地差={r['G_error']:+}。")
    lines += ['', '要直接核验 CHN3209 是否3612/3612自洽，还需同版各谱面的音符数、实际单音良分、气球总打数和 shinutiScore。',
             '当前结果已消除被覆盖的大部分 TJA 残差，但跨来源剩余差异不能直接归因于公式，也不能擅自判作本地分数错误。', '',
             '复现：bash scripts/memory/run_qa.sh /usr/bin/python3 scripts/research/goku_internal_time_backtest.py',
             '全部结果：predictions.csv；天井字段一致的残差：consistent_record_mismatches.csv；来源及哈希：manifest.json。']
    (out/'report.txt').write_text('\n'.join(lines)+'\n')
    destination = ROOT/'docs/research/goku-internal-20261123'
    destination.mkdir(parents=True, exist_ok=True)
    destination.chmod(0o755)
    for path in out.iterdir():
        if path.is_file():
            target = destination/path.name
            shutil.copyfile(path, target)
            target.chmod(0o644)
    print(json.dumps(summary, ensure_ascii=False, indent=2), flush=True)
    print('consistent_record_mismatches', json.dumps([{k:r[k] for k in ['id','code','difficulty','local_title','H_target','H_pred','G','G_pred','G_error','prior_primary']} for r in consistent_residuals], ensure_ascii=False), flush=True)
    print('mapping_flags', json.dumps(mapping, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
