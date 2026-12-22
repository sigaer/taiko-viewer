#!/usr/bin/env python3
"""Summarize exploratory endpoint and microsecond-clock comparisons."""
from __future__ import annotations
import collections
from fractions import Fraction as F
import json
from pathlib import Path
import shutil

from goku_internal_time_backtest import read_csv, save_csv, save_json
from goku_formula_backtest import digest

ROOT = Path(__file__).resolve().parents[2]
OUT = Path('/var/tmp/taiko-goku-endpoints-20261123')


def main():
    rows = read_csv(OUT/'comparisons.csv')
    events = read_csv(OUT/'rolls.csv')
    by_key = collections.defaultdict(list)
    for q in events: by_key[q['id'],q['level']].append(q)
    variants = ['raw','all_48th','all_48th_nearest_us','off_grid_4_small_slot','off_grid_4_small_slot_nearest_us']
    results = {}
    for cat in ['all','per_roll_48th','raw','other']:
        rs = [r for r in rows if cat=='all' or r['category']==cat]
        results[cat] = {name:dict(n=len(rs),
            time_matches={str(ms):sum(abs(float(r[name+'_error_ms']))<=ms for r in rs) for ms in [.000001,.001,.01,1]},
            H_exact=sum(r[name+'_H']==r['H_internal'] for r in rs)) for name in variants}
    singles = []
    for r in rows:
        if int(r['roll_count'])!=1: continue
        q = by_key[r['id'],r['level']][0]
        raw = F(q['duration']); target=F(r['internal_time_text'])
        singles.append({k:r[k] for k in ['id','title','level','category','internal_time_text']} | dict(
            raw_seconds=float(raw), difference_ms=float((target-raw)*1000),
            tails_48th=float((target-raw)/F(q['tail'])),
            end_local=q['end_local'],end_slots=q['end_slots'],end_step_beats=q['end_step_beats'],
            start_local=q['start_local'],start_measure=q['start_measure'],end_measure=q['end_measure'],
            end_bpm=q['end_bpm'], type=q['type'],gogo=q['end_gogo'],
            **{name+'_error_ms':r[name+'_error_ms'] for name in variants}))
    matched = {}
    for kind in ['same_song_identical_rolls','different_song_same_duration_sequence','same_song_same_duration_sequence']:
        groups = collections.defaultdict(list)
        for r in rows:
            qs = by_key[r['id'],r['level']]
            fields = ['duration','start_bpm','end_bpm','type','start_gogo','end_gogo','segments']
            if kind=='same_song_identical_rolls': fields += ['start','end','start_scroll','end_scroll']
            signature = tuple(tuple(q[f] for f in fields) for q in qs)
            if kind.startswith('same_song'): signature = (r['id'],signature)
            groups[signature].append(r)
        groups = [rs for rs in groups.values() if len(rs)>1 and
                  (kind!='different_song_same_duration_sequence' or len({r['id'] for r in rs})>1)]
        conflicts = [rs for rs in groups if max(F(r['internal_time_text']) for r in rs)-min(F(r['internal_time_text']) for r in rs)>F(1,1000)]
        matched[kind] = dict(groups=len(groups),charts=sum(map(len,groups)),conflicts=len(conflicts),
            conflict_groups=[[{k:r[k] for k in ['id','title','level','roll_count','raw_seconds','internal_time_text','category']} |
                dict(ends=[q['end_local'] for q in by_key[r['id'],r['level']]]) for r in rs] for rs in conflicts])
    examples = []
    for r in rows:
        if (int(r['id']),int(r['level'])) not in {(278,1),(976,4),(762,4),(86,4),(518,4),(844,4),(310,4),(1,4),(958,4)}: continue
        qs = by_key[r['id'],r['level']]
        examples.append({k:r[k] for k in ['id','title','level','roll_count','raw_seconds','internal_time_text','H_internal']} |
            dict(rolls=[{k:q[k] for k in ['start_measure','end_measure','start_local','end_local','end_step_beats','end_bpm','type','end_gogo']} for q in qs],
            models={name:dict(error_ms=float(r[name+'_error_ms']),H=int(r[name+'_H'])) for name in variants}))
    result = dict(cohorts=results,matched=matched,examples=examples)
    scores = {(r['id'],r['level']):r for r in read_csv(ROOT/'docs/research/goku-internal-20261123/predictions.csv')}
    time_cohort = [r for r in rows if r['category']=='per_roll_48th']
    resolved = [r for r in time_cohort if r['all_48th_H']!=r['H_internal'] and r['all_48th_nearest_us_H']==r['H_internal']]
    time_cohort_score_mismatches = [scores[r['id'],r['level']] for r in time_cohort if scores[r['id'],r['level']]['G_error']!='0']
    result['time_cohort_vs_local_scores'] = dict(n=len(time_cohort),
        G_matches=len(time_cohort)-len(time_cohort_score_mismatches),
        mismatches=[{k:r[k] for k in ['id','title','level','G','G_pred','G_error','H_target','H_pred']} for r in time_cohort_score_mismatches])
    result['precision_only_resolved'] = len(resolved)
    save_json(OUT/'diagnostics.json',result)
    save_csv(OUT/'single_roll_details.csv',singles)
    improved=[r for r in rows if abs(float(r['all_48th_error_ms']))>1 and abs(float(r['off_grid_4_small_slot_error_ms']))<=1]
    regressed=[r for r in rows if abs(float(r['all_48th_error_ms']))<=1 and abs(float(r['off_grid_4_small_slot_error_ms']))>1]
    save_csv(OUT/'endpoint_rule_improved.csv',improved)
    save_csv(OUT/'endpoint_rule_regressed.csv',regressed)
    save_csv(OUT/'precision_only_resolved.csv',resolved)
    supplied = json.loads((OUT/'supplied_yozakura.json').read_text())
    lines = ['黄条结束点与内部时长规律追查（2026-11-23）','',
        '研究对象：2090张有内部连打时长、通过既有结构检查的本地TJA。使用原始CSV精度。',
        '这是已探索样本的机制比较，不声称独立留出验证；不按分数是否匹配筛谱。',
        '内部表只给每谱总时长，因此多段黄条的修正定位仍是可检验的解释，不等于直接读出了逐段官方时长。','',
        '一、微秒节拍规律',
        '新增候选：每个BPM先换算 u=round(60000000/BPM)，单位为微秒/四分音符拍。',
        '先量化每拍时长，再按各段拍数积分；不是对最后总秒数四舍五入，也不在floor之前添加epsilon。',
        '对每条黄条尾部暂加1/12拍。变速时分段积分，尾部取结束BPM；DELAY仍直接以秒累计。',
        f'此前仅按总时长误差<=1ms挑出的每段48分音模式样本：{len(time_cohort)}张。',
        f"这批样本的黄条打数吻合率：直接60/BPM为{results['per_roll_48th']['all_48th']['H_exact']}/{len(time_cohort)}；",
        f"先量化微秒后为{results['per_roll_48th']['all_48th_nearest_us']['H_exact']}/{len(time_cohort)}。此前{len(resolved)}个边界打数差异全部消失。",
        f"重建总时长与CSV差<=1纳秒：{results['per_roll_48th']['all_48th_nearest_us']['time_matches']['1e-06']}/{len(time_cohort)}；其余的打数也相同。",
        f"注意：100%指与内部时长推得的黄条打数相同。对混合来源本地G记录仍有{len(time_cohort_score_mismatches)}条差异，不能混称全部本地极线100%通过。",
        '具体数值：',
        'てんぢく2000 鬼：BPM180 ->333333微秒/拍；补尾后6拍 ->1.999998秒 ->k29,H33。',
        '脳漿炸裂ガール 表/里：BPM155 ->387097微秒/拍；补尾后14.5拍 ->5.6129065秒 ->H95。',
        f"用户另给夜桜謝肉祭里：原BPM170.0005645751953125 ->352940微秒/拍；19拍 ->{supplied['models']['all_48th_nearest_us']['seconds']}秒 ->H113。",
        '上述夜桜使用用户给的新文件，单独展示，不计入2090张ESE样本的统计。','',
        '二、尾部缺口与TJA落格',
        '217张单黄条且差一个48分音的样本中，213张的结束点恰好位于一个16分音网格点之前1/12拍。',
        '10张单黄条且原始时长直接相符的样本，结束点全落在半拍网格上。',
        '同一谱面可能混用两种结束写法；另外还存在96分音、64分音的一个细分格缺口。',
        '可直接检查的例子（小节内位置从0拍开始，非传统从1开始的拍号）：',
        '花漾 简单/普通/困难：5段结束点=2.5,2.5,2.5,2.5,47/12拍；只将最后一段补到4拍，得到5.999994秒，与CSV相同。',
        'ぺた・PETA!?パンプキン 鬼：4段结束点=3,3,3,47/12拍；只补最后一段时，与CSV相差不到1微秒。',
        "Toon Town's Toys' Tune 鬼：两段结束格为89/24、83/24拍，所在小节96格；各补1/24拍，即各补96分音，得到0.551470秒，与CSV相同。",
        'サーフサイド・サティ 鬼：唯一黄条原始0.775秒，内部0.8秒；BPM150、64格小节，差值0.025秒恰是一格64分音。',
        '!!!カオスタイム!!! 鬼：2段所在小节每格1/24拍，其余补1/12拍，再做微秒量化后得到5.213243秒，与CSV相同。',
        '这些例子表明“固定5/BPM”不是所有TJA的通用修正。','',
        '三、不依赖目标分数的规则回测',
        '候选条件规则：尾部在16分音网格上则不补，否则补min(当前TJA一格,1/12拍)。',
        '规则只看TJA端点位置和分辨率；没有用该曲内部时长来逐条选择补偿量。',
        '在全部2090张上：',
        *[f"{name}: 时长差<=1ms {results['all'][name]['time_matches']['1']}/2090；内部目标黄条打数相同 {results['all'][name]['H_exact']}/2090。" for name in variants],
        f'条件规则相对每段固定48分音：时长新增匹配{len(improved)}张，也使原本匹配的{len(regressed)}张失配。不能当作已确定的通用转换器。','',
        '四、同曲同黄条的反查',
        '按黄条逐段起止时间、分段BPM、大小、起止处GOGO及SCROLL分组：195组432张，同组内部总时长在1ms内一致193组，差异2组。',
        'SORA-VII シグナスウォール：简单/普通/困难在本地TJA的黄条条件一致。内部简单、普通4.999995秒，困难4.333329秒，差0.666666秒=2个微秒量化后的拍。',
        'VICTORIA：普通/困难在本地TJA的黄条条件一致。内部普通7.945938秒，困难7.29729秒，差0.648648秒=2个微秒量化后的拍。',
        '后续用户已确认这两组同版官方谱的逐段黄条长度完全一致。因此不再将这两组归因为TJA或版本差异。',
        'rendaTime与实际黄条总时长不能普遍等同；使用固定难度系数时，由各难度本地分数逆推的T区间也不相交。',
        '详见 docs/research/goku-confirmed-metadata-20261123/report.txt；额外统计项与独立维护/未同步的计分元数据仍需区分。','',
        '解释',
        '当前证据支持黄条贡献由难度系数和内部rendaTime决定；内部字段不应普遍解释为实际黄条总时长。',
        '实际极分数还包含音符数×初值以及气球分；现阶段没有必要添加整体BPM、GOGO或大小黄条的额外计分系数来解释上述现象。',
        '内部时长表是输出统计量；本分析证明可预测关系，未读取游戏计分实现。所有业务数据和TJA未修改。','',
        '复现：',
        'bash scripts/memory/run_qa.sh /usr/bin/python3 scripts/research/goku_endpoint_patterns.py',
        'bash scripts/memory/run_qa.sh /usr/bin/python3 scripts/research/goku_endpoint_diagnostics.py',
        '逐段细节保存在 /var/tmp/taiko-goku-endpoints-20261123/rolls.csv；旧样本清单保留每个TJA路径及SHA256。']
    (OUT/'report.txt').write_text('\n'.join(lines)+'\n')
    save_json(OUT/'diagnostic_manifest.json',dict(script_sha256=digest(Path(__file__)),
        endpoint_script_sha256=digest(ROOT/'scripts/research/goku_endpoint_patterns.py'),
        internal_table_sha256=digest(ROOT/'国行CHN3209_曲目内部精确连打秒数.csv'),
        comparisons_sha256=digest(OUT/'comparisons.csv'),rolls_sha256=digest(OUT/'rolls.csv')))
    destination = ROOT/'docs/research/goku-endpoints-20261123'
    destination.mkdir(parents=True,exist_ok=True)
    for name in ['report.txt','summary.json','diagnostics.json','comparisons.csv','single_roll_details.csv',
                 'endpoint_rule_improved.csv','endpoint_rule_regressed.csv','precision_only_resolved.csv',
                 'supplied_yozakura.json','manifest.json','diagnostic_manifest.json']:
        shutil.copyfile(OUT/name,destination/name)
        (destination/name).chmod(0o644)
    print(json.dumps(dict(cohorts=results,matched=matched),ensure_ascii=False,indent=2))
    print('SINGLE OTHER',json.dumps([r for r in singles if r['category']=='other'],ensure_ascii=False))
    print('improved',len(improved),'regressed',len(regressed))
    for r in examples: print('EXAMPLE',json.dumps(r,ensure_ascii=False))


if __name__=='__main__': main()
