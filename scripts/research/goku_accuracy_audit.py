#!/usr/bin/env python3
"""Audit observed accuracy denominators and robustness of confirmed counterpairs.

No fitted chart exceptions, no target-dependent rule selection. Formula inputs
and fully predicted initial/score results are distinguished. Run via run_qa.sh.
"""
from __future__ import annotations
import collections
import csv
from fractions import Fraction as F
import json
from pathlib import Path
import shutil
import sys

from goku_formula_backtest import digest
from goku_internal_time_backtest import read_csv, save_csv, save_json, FIELDS, LEVELS
from goku_local_constraints import DATA, load_local
from goku_endpoint_patterns import parse_all, quantized_period, on_grid, COEFF

ROOT=Path(__file__).resolve().parents[2]
OUT=Path('/var/tmp/taiko-goku-accuracy-20261123')


def count_hits(t,level):
    c=COEFF[int(level)]
    k=(t.numerator*c.numerator)//(t.denominator*c.denominator)
    return (9*k+7)//8


def predict(r,h):
    n,b,i,g=(int(r[k]) for k in ['N','B','I','G'])
    ip=10*(-(-(1_000_000-100*(b+h))//(10*n)))
    return dict(H_pred=h,I_pred=ip,G_actual_I=n*i+100*(b+h),G_predicted_I=n*ip+100*(b+h),
        I_error=ip-i,G_error=n*i+100*(b+h)-g,G_predicted_I_error=n*ip+100*(b+h)-g)


def stats(rs):
    n=len(rs)
    if not n:return dict(n=0)
    values=dict(G_actual_I=sum(r['G_error']==0 for r in rs),I=sum(r['I_error']==0 for r in rs),
        G_predicted_I=sum(r['G_predicted_I_error']==0 for r in rs),
        I_and_G=sum(r['I_error']==0 and r['G_predicted_I_error']==0 for r in rs),
        G_actual_I_within100=sum(abs(r['G_error'])<=100 for r in rs),
        G_predicted_I_within100=sum(abs(r['G_predicted_I_error'])<=100 for r in rs))
    return dict(n=n,exact=values,percent={k:100*v/n for k,v in values.items()},
        chart_count_needed_for_99pct=(99*n+99)//100)


def intervals(h,c,cap):
    out=[]
    for candidate in range(max(0,h-cap),h+cap+1):
        k=8*candidate//9
        if (9*k+7)//8==candidate:out.append((F(k)/c,F(k+1)/c))
    return out


def intersect_all(groups):
    out=groups[0]
    for xs in groups[1:]:
        out=[(max(a,c),min(b,d)) for a,b in out for c,d in xs if max(a,c)<min(b,d)]
    return out


def write_report():
    internal=json.loads((OUT/'internal_accuracy.json').read_text())
    tja=json.loads((OUT/'tja_accuracy.json').read_text())
    proofs=json.loads((OUT/'counterpair_robustness.json').read_text())
    universe=json.loads((OUT/'coverage.json').read_text())
    def metric(label,m):
        return (f"{label}：n={m['n']}；实际初值代入时极线精确 {m['exact']['G_actual_I']}/{m['n']}={m['percent']['G_actual_I']:.6f}%；"
            f"初值精确 {m['exact']['I']}/{m['n']}={m['percent']['I']:.6f}%；"
            f"预测初值后极线精确 {m['exact']['G_predicted_I']}/{m['n']}={m['percent']['G_predicted_I']:.6f}%；"
            f"初值与极线同时精确 {m['exact']['I_and_G']}/{m['n']}={m['percent']['I_and_G']:.6f}%。")
    lines=['极线公式的精确命中率与例外论证（2026-11-23）','',
        '所有“精确”均要求零分误差；不是相对误差99%，不是把±100分算作通过。',
        '同时报告使用实际初值的极线公式，以及预测初值和极线的完整流程。',
        '全部计算保留十进制/有理数精度；仅采用用户确认的脳漿炸裂ガール表鬼更正1005740。','',
        '一、已知内部rendaTime',
        'k=floor(c*T)，H=ceil(9*k/8)，c=6/7.5/10/15/15。',
        'I预测=10*ceil((1000000-100*(B+H))/(10*N))；G预测=N*I预测+100*(B+H)。',
        metric('全部可对照记录，保留特殊谱及字段冲突',internal['all_evaluable']),
        metric('满足天井=N*I+100*B的记录',internal['tenjo_consistent']),
        metric('既有结构检查通过、有TJA可核对的黄条谱',internal['structural']),
        metric('字段自洽记录中仅鬼/里',internal['tenjo_consistent_oni_ura']),
        '字段自洽筛选没有按公式残差剔除样本；删除的是20张不满足上述恒等式的记录。',
        '结构检查包括分歧、不可击破气球、缺字段、物量等，具体资格沿用既有load_local；不按命中结果筛选。',
        '全部3480条的“初值与极线同时精确”是3445/3480=98.994253%，严格说仍差1张才达到99%；不能四舍五入后宣称已超过99%。',
        '字段自洽3460条有13条极线差异，加上linda简单/普通/鬼3张实际初值比最小预测高10，完整流程共16条差异。',
        '鬼/里967条的完整流程953条命中=98.552223%；整体超过99%不意味着每一难度都超过99%。','',
        '分难度（均为字段自洽记录）',
        *[metric(label,m) for label,m in internal['by_level'].items()],
        '', '二、只从TJA自动推算',
        '这次扩展到全部3162张结构检查通过的有黄条谱，不限于内部表覆盖的2090张；另1072张没有内部时长也参加回测。',
        '按用户提供的新版夜桜謝肉祭替换该曲里谱的研究输入，其余使用原ESE谱面；不改业务源文件。',
        '预先固定两个候选：每段补1/12拍；或在16分音网格上不补，否则补min(TJA当前一格,1/12拍)。',
        '两者都按每个BPM的每拍时长四舍五入到整数微秒，再逐段累计。没有逐曲挑选更容易命中的候选。',
        metric('固定48分音补尾+微秒量化',tja['fixed_48th_microseconds']['all_structural']),
        metric('按结束落格补尾+微秒量化',tja['conditional_slot_microseconds']['all_structural']),
        metric('固定补尾：既有时长一致子集',tja['fixed_48th_microseconds']['prior_timing_consistent']),
        metric('按落格补尾：既有时长一致子集',tja['conditional_slot_microseconds']['prior_timing_consistent']),
        '只看初值，按落格候选达到3132/3162=99.051233%；极线同时精确却只有2840/3162=89.816572%。初值以10分为单位取整，会掩盖较小的黄条打数差异。',
        '既有时长一致子集的两种规则同时命中率相同，都是2656/2785=95.368043%。',
        '这衡量从现有TJA到分数的整条流程，不把未确认TJA的误差直接判为计分公式错误。',
        '端点规则是在部分既有样本上探索形成的；新增1072张虽未用于内部时长端点比较，但也不称为从未接触的盲测样本。','',
        '三、已确认两组例外的严格程度',
        '用户已确认同版官方谱逐段黄条长度一致：SORA-VII简单/普通/困难；VICTORIA普通/困难。',
        '固定当前本地N/I/B，先由G反推H=(G-N*I)/100-B，再求允许的共同T区间。',
        'SORA-VII三谱区间：[29/6,5)、[74/15,76/15)、[43/10,22/5)，交集为空。',
        'VICTORIA两谱区间：[118/15,8)、[36/5,73/10)，交集为空。',
        '因此该结论不依赖对真实秒数、补尾方式或微秒量化的选择；任何共同T都不能精确解释同组记录。']
    for p in proofs:
        lines.append(f"{p['title']}：每谱均允许±100分误差时，共同T仍不存在。允许最大绝对误差至少达到{p['minimum_uniform_score_error_points']}分才首次存在共同T。")
        lines.append(f"达到下界的示例T={p['witness_seconds']}秒，各谱预测分数差={[(x['level'],x['score_error']) for x in p['witness']]}。")
    lines+=['这表示保持N/I/B固定时，无论怎么选择共同T，至少一谱要偏离300分或400分；不是声称真实记录必定错了这些分。',
        '它严格排除了“固定难度系数+共同物理时长”的当前模型；没有区分额外统计项、独立配点或旧计分元数据等机制。',
        '同版物理黄条一致来自用户核验；当前G仍为本地记录，尚未直接读取同版CHN shinutiScore。因此证明的前提是这些N/I/B/G记录有效。','',
        '四、覆盖范围',
        f"内部表共{universe['internal_table_cells']}条，可对照{universe['evaluable']}条，缺少有效本地目标{universe['unverified']}条；未验证条目不算通过。",
        f"当前本地含ID的记录共{universe['canonical_record_count']}条，不能把内部表子集的命中率宣称为整个曲库已验证覆盖率。",
        '上述百分比是当前非随机、同曲难度相关样本的回测结果，不是对所有版本或未见谱面的统计保证。',
        '当前能够支持的表述：已知内部时长且本地字段自洽时，初值+极线精确命中99.54%；纯TJA自动重建极线尚未达到99%。','',
        '复现：bash scripts/memory/run_qa.sh /usr/bin/python3 scripts/research/goku_accuracy_audit.py',
        '只重建报告：bash scripts/memory/run_qa.sh /usr/bin/python3 scripts/research/goku_accuracy_audit.py --report-only']
    (OUT/'report.txt').write_text('\n'.join(lines)+'\n')
    dest=ROOT/'docs/research/goku-accuracy-20261123'
    dest.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(OUT/'report.txt',dest/'report.txt');(dest/'report.txt').chmod(0o644)


def main():
    OUT.mkdir(parents=True,exist_ok=True)
    if '--report-only' in sys.argv:
        write_report()
        return
    old_manifest=json.loads((ROOT/'docs/research/goku-internal-20261123/manifest.json').read_text())
    for path,h in old_manifest['input_hashes'].items():
        if digest(Path(path))!=h:raise ValueError('Input changed since internal-time audit: '+path)
    source=ROOT/'国行CHN3209_曲目内部精确连打秒数.csv'
    times={(r['uniqueId'],str(l)):F(r[f]) for r in read_csv(source)
           for l,f in enumerate(FIELDS,1) if r[f].strip()}
    canonical={(int(r['id']),int(r['level'])):r for r in json.loads((DATA/'taiko_goku_onis.json').read_text()) if r.get('id') is not None}
    internal=[]
    for old in read_csv(ROOT/'docs/research/goku-internal-20261123/predictions.csv'):
        key=int(old['id']),int(old['level'])
        target=canonical[key]
        g=1005740 if key==(310,4) else target['goku_score']
        if (int(old['N']),int(old['I']),int(old['G']))!=(target['max_combo'],target['initial_points'],g):
            raise ValueError('Canonical target changed')
        r=dict(old,N=int(old['N']),I=int(old['I']),B=int(old['B']),G=int(old['G']),level=key[1],id=key[0])
        p=predict(r,count_hits(times[old['id'],old['level']],key[1]))
        if p['H_pred']!=int(old['H_pred']) or p['G_predicted_I_error']!=int(old['G_predicted_I_error']):
            raise ValueError('Independent scoring recomputation disagrees')
        internal.append(r|p)
    consistent=[r for r in internal if r['local_tenjo_consistent']=='True']
    cohorts=dict(all_evaluable=stats(internal),tenjo_consistent=stats(consistent),
        structural=stats([r for r in internal if r['prior_selected']=='True']),
        tenjo_consistent_without_named_duet=stats([r for r in consistent if r['named_duet']!='True']),
        tenjo_consistent_positive_time=stats([r for r in consistent if times[str(r['id']),str(r['level'])]>0]),
        tenjo_consistent_oni_ura=stats([r for r in consistent if r['level']>=4]),
        by_level={LEVELS[l-1]:stats([r for r in consistent if r['level']==l]) for l in range(1,6)})
    print('INTERNAL',json.dumps(cohorts,ensure_ascii=False),flush=True)
    save_json(OUT/'internal_accuracy.json',cohorts)
    # The existing structural eligibility did not select on the score residual.
    rows=load_local(OUT)
    for r in rows:
        if (r['id'],r['level'])==(310,4):r['G']=1005740
    keys={(r['id'],r['level']):r for r in rows}
    cache=Path('/var/tmp/taiko-goku-endpoints-20261123/rolls.csv')
    endpoint_manifest=json.loads((ROOT/'docs/research/goku-endpoints-20261123/diagnostic_manifest.json').read_text())
    if digest(cache)!=endpoint_manifest['rolls_sha256']:raise ValueError('Endpoint cache changed')
    events=collections.defaultdict(list)
    with cache.open(encoding='utf-8-sig',newline='') as file:
        for q in csv.DictReader(file):
            key=int(q['id']),int(q['level'])
            for k in ['duration','end_bpm','end_local','end_step_beats','delay']:q[k]=F(q[k])
            q['segments']=[[F(b),F(p)] for b,p in json.loads(q['segments'])]
            events[key].append(q)
    missing=[]
    for key,r in keys.items():
        if key in events:
            if len(events[key])!=r['m']:raise ValueError('Cached event count mismatch')
            if abs(float(sum((q['duration'] for q in events[key]),F(0)))-r['raw_T'])>1e-6:raise ValueError('Cached duration mismatch')
        else:missing.append(dict(id=r['id'],level=r['level'],tja_path=r['tja_path'],tja_sha256=r['tja_sha256'],roll_count=r['m'],raw_T=r['raw_T']))
    print('PARSING_ADDITIONAL_CHARTS',len(missing),flush=True)
    parse_all(missing)
    for r in missing:events[r['id'],r['level']]=r['rolls']
    predicted=[]
    for r in rows:
        qs=events[r['id'],r['level']]
        raw=sum((q['duration'] for q in qs),F(0))
        qr=sum((sum((b*quantized_period(p,'nearest_us') for b,p in q['segments']),q['delay']) for q in qs),F(0))
        timing=dict(raw=raw,
            fixed_48th_microseconds=qr+sum((quantized_period(q['end_bpm'],'nearest_us')/12 for q in qs),F(0)),
            conditional_slot_microseconds=qr+sum((min(F(1,12),q['end_step_beats'])*quantized_period(q['end_bpm'],'nearest_us')
                for q in qs if not on_grid(q['end_local'],4)),F(0)))
        for model,t in timing.items():
            result={k:r[k] for k in ['id','level','title','N','B','I','G','local_timing_status','split','tja_path']}
            result.update(model=model,T_pred=str(t),internal_time_available=(str(r['id']),str(r['level'])) in times)
            result.update(predict(r,count_hits(t,r['level'])))
            predicted.append(result)
    # Supplied Yozakura is an explicitly provided alternate input, not a fitted exception.
    supplied=json.loads((ROOT/'docs/research/goku-endpoints-20261123/supplied_yozakura.json').read_text())
    aliases={'fixed_48th_microseconds':'all_48th_nearest_us','conditional_slot_microseconds':'off_grid_4_small_slot_nearest_us','raw':'raw'}
    authoritative=[]
    for r in predicted:
        if (r['id'],r['level'])==(60,5):
            t=F(supplied['models'][aliases[r['model']]]['exact_seconds'])
            authoritative.append(r|dict(T_pred=str(t),tja_path=supplied['tja_path'])|predict(r,count_hits(t,r['level'])))
        else:authoritative.append(r)
    tja_results={}
    for model in aliases:
        rs=[r for r in authoritative if r['model']==model]
        tja_results[model]=dict(all_structural=stats(rs),
            internal_overlap=stats([r for r in rs if r['internal_time_available']]),
            no_internal_time=stats([r for r in rs if not r['internal_time_available']]),
            prior_timing_consistent=stats([r for r in rs if r['local_timing_status']=='consistent']),
            by_level={LEVELS[l-1]:stats([r for r in rs if r['level']==l]) for l in range(1,6)},
            original_ESE_all_structural=stats([r for r in predicted if r['model']==model]))
    save_json(OUT/'tja_accuracy.json',tja_results)
    save_csv(OUT/'tja_predictions.csv',authoritative)
    # Robustness: find the smallest uniform score-error allowance that permits
    # any shared T, holding the independently recorded N/I/B fixed.
    confirmed=json.loads((ROOT/'docs/research/goku-confirmed-metadata-20261123/summary.json').read_text())
    proofs=[]
    for sid in [719,641]:
        cs=[r for r in confirmed['cases'] if r['id']==sid and r['user_confirmed_equal_rolls']]
        for cap in range(51):
            xs=intersect_all([intervals(int(r['H_local']),COEFF[r['level']],cap) for r in cs])
            if xs:break
        else:raise ValueError('Search bound exhausted')
        witness=sum(xs[0])/2
        proofs.append(dict(id=sid,title=cs[0]['title'],
            exact_intersection_exists=bool(intersect_all([intervals(int(r['H_local']),COEFF[r['level']],0) for r in cs])),
            intersection_with_100_points_each_exists=bool(intersect_all([intervals(int(r['H_local']),COEFF[r['level']],1) for r in cs])),
            minimum_uniform_score_error_points=100*cap,
            first_feasible_intervals=[[str(a),str(b)] for a,b in xs],witness_seconds=str(witness),
            witness=[dict(level=r['level'],actual_H=int(r['H_local']),pred_H=count_hits(witness,r['level']),
                          score_error=100*(count_hits(witness,r['level'])-int(r['H_local']))) for r in cs]))
    save_json(OUT/'counterpair_robustness.json',proofs)
    universe=dict(internal_table_cells=len(times),evaluable=len(internal),unverified=len(times)-len(internal),
        canonical_record_count=len(canonical),
        verified_full_pipeline_matches_out_of_table=sum(r['G_predicted_I_error']==0 for r in internal),
        accuracy_is_observed_not_a_random_sample_generalization=True)
    save_json(OUT/'coverage.json',universe)
    save_json(OUT/'manifest.json',dict(script_sha256=digest(Path(__file__)),
        internal_input_hashes=old_manifest['input_hashes'],endpoint_cache_sha256=digest(cache),
        tja_input_hashes={r['tja_path']:r['tja_sha256'] for r in rows},
        supplied_yozakura_sha256=supplied['tja_sha256'],
        caveat='Cross-source score agreement; endpoint heuristics are exploratory and were developed using part of this dataset. No target-dependent per-chart best-of selection.'))
    print('TJA',json.dumps({k:{n:v[n] for n in ['all_structural','internal_overlap','no_internal_time','prior_timing_consistent']} for k,v in tja_results.items()},ensure_ascii=False),flush=True)
    print('PROOFS',json.dumps(proofs,ensure_ascii=False),flush=True)
    print('COVERAGE',json.dumps(universe,ensure_ascii=False),flush=True)
    destination=ROOT/'docs/research/goku-accuracy-20261123'
    destination.mkdir(parents=True,exist_ok=True)
    for name in ['internal_accuracy.json','tja_accuracy.json','tja_predictions.csv','counterpair_robustness.json','coverage.json','manifest.json']:
        shutil.copyfile(OUT/name,destination/name);(destination/name).chmod(0o644)
    write_report()


if __name__=='__main__':main()
