#!/usr/bin/env python3
"""Evaluate the supplied CHN two-stage rule against unchanged local targets.

No epsilon is added to floor(): the supplied example depends on retaining
sub-microsecond differences. Timing alternatives are separately labelled.
"""
from __future__ import annotations
import argparse
import collections
import csv
from fractions import Fraction
import importlib.util
import json
from pathlib import Path
import re
import shutil
import sys

import numpy as np

from goku_formula_backtest import COURSES, digest, read_tja, summarize
from goku_local_constraints import DATA, TJAS, load_local
from goku_bpm_backtest import PARSER, arrays, save_json

COEFFICIENTS={1:6.,2:7.5,3:10.,4:15.,5:15.}
ANCHORS={(1165,4),(236,4),(310,4),(310,5)}


def two_stage(t, c):
    k=np.floor(t*c).astype(np.int64)
    return (9*k+7)//8, k


def rational_timings(rows):
    """Exact logical TJA durations, NOT a reconstruction of a binary game field."""
    spec=importlib.util.spec_from_file_location('two_stage_exact_tja',PARSER)
    parser=importlib.util.module_from_spec(spec);sys.modules[spec.name]=parser;spec.loader.exec_module(parser)
    by_path=collections.defaultdict(list)
    for i,r in enumerate(rows):by_path[r['tja_path']].append((i,r))
    totals=[None]*len(rows)
    def number(s):
        m=re.search(r'[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?',s)
        if not m:raise ValueError('invalid numeric command')
        return Fraction(m.group())
    for path,entries in by_path.items():
        lines=read_tja(TJAS/path).splitlines()
        header=next((number(s.split(':',1)[1]) for s in lines if s.strip().upper().startswith('BPM:')),Fraction(120))
        wanted={COURSES[r['level']-1]:(i,r) for i,r in entries}
        for block in parser._split_courses(lines):
            key=parser._COURSE_KEY.get(block.name,block.name)
            if key not in wanted:continue
            i,row=wanted.pop(key);_,paths=parser._expand_branches(block.chart_lines)
            bpm=header;ratio=Fraction(1);active=None;duration=Fraction(0);rolls=[]
            for measure in parser._build_measures(paths['M']):
                slots=sum(len(c.text) for c in measure.components if isinstance(c,parser._NoteChunk))
                current_ratio=ratio
                for c in measure.components:
                    if isinstance(c,parser._NoteChunk) and c.text:break
                    if isinstance(c,parser._Command) and c.name=='MEASURE':
                        current_ratio=Fraction(c.arg.replace(' ',''))
                beat_step=4*current_ratio/slots if slots else Fraction(0)
                for comp in measure.components:
                    if isinstance(comp,parser._Command):
                        if comp.name=='BPMCHANGE':bpm=number(comp.arg)
                        elif comp.name=='MEASURE':ratio=Fraction(comp.arg.replace(' ',''))
                        elif comp.name=='DELAY' and active is not None:duration+=max(Fraction(0),number(comp.arg))
                        continue
                    step=beat_step*60/bpm
                    for ch in comp.text:
                        if ch in '5679' and active is None:active=ch;duration=Fraction(0)
                        elif ch=='8' and active is not None:
                            if active in '56':rolls.append((duration,duration+5/bpm))
                            active=None
                        if active is not None:duration+=step
                if not slots and active is not None:duration+=current_ratio*240/bpm
            if len(rolls)!=row['m']:raise ValueError('rational roll count mismatch')
            raw=sum((r[0] for r in rolls),Fraction(0));restored=sum((r[1] for r in rolls),Fraction(0))
            if abs(float(raw)-row['raw_T'])>1e-6:raise ValueError('rational and float timelines differ materially')
            totals[i]=(raw,restored)
    if any(t is None for t in totals):raise ValueError('missing rational timeline')
    return totals


def results(a,p,mask):
    # Integer arithmetic preserves ceil-to-10 without tolerance hacks.
    N=a['N'].astype(np.int64);B=a['B'].astype(np.int64)
    initial=10*(-(-(1_000_000-100*(B+p))//(10*N)))
    score_from_actual=N*a['I']+100*(B+p)
    score_from_prediction=N*initial+100*(B+p)
    return dict(H=summarize((p[mask]-a['y'][mask]).tolist()),
                I=summarize((initial[mask]-a['I'][mask]).tolist()),
                G_actual_I=summarize((score_from_actual[mask]-a['G'][mask]).tolist()),
                G_predicted_I=summarize((score_from_prediction[mask]-a['G'][mask]).tolist()),
                below_million_actual_I=int((score_from_actual[mask]<1e6).sum()),
                below_million_predicted_I=int((score_from_prediction[mask]<1e6).sum()))


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--output',type=Path,default=Path('/var/tmp/taiko-goku-two-stage-20261123'))
    args=parser.parse_args();out=args.output;out.mkdir(parents=True,exist_ok=True)
    before=digest(DATA/'taiko_goku_onis.json')
    rows=load_local(out);a=arrays(rows);c=np.array([COEFFICIENTS[r['level']] for r in rows])
    primary=np.array([r['local_timing_status']=='consistent' for r in rows]);test=primary&a['test']
    raw=np.array([r['raw_T'] for r in rows]);nominal=np.array([r['nominal_T'] for r in rows])
    timing={'tja_raw_float64':raw,'restored_tail_float64':nominal,
            'local_record_as_is':np.array([r['local_roll_total'] for r in rows]),
            'restored_tail_rounded_6dp':np.round(nominal,6),
            'restored_tail_rounded_9dp':np.round(nominal,9)}
    models={};predictions={};ks={}
    for name,t in timing.items():
        p,k=two_stage(t,c);predictions[name]=p;ks[name]=k
        models[name]=dict(primary=results(a,p,primary),test=results(a,p,test),
                         full_diagnostic=results(a,p,np.ones(len(rows),dtype=bool)),
                         by_level={str(level):results(a,p,primary&np.array([r['level']==level for r in rows])) for level in range(1,6)})
    exact=rational_timings(rows)
    for name,column in [('tja_raw_rational',0),('restored_tail_rational',1)]:
        k=np.array([int((t[column]*Fraction(str(c[i])))//1) for i,t in enumerate(exact)],dtype=np.int64)
        p=(9*k+7)//8;predictions[name]=p;ks[name]=k
        models[name]=dict(primary=results(a,p,primary),test=results(a,p,test),full_diagnostic=results(a,p,np.ones(len(rows),dtype=bool)))
    k=np.floor(nominal.astype(np.float32)*c.astype(np.float32)).astype(np.int64)
    p=(9*k+7)//8;predictions['restored_tail_float32']=p;ks['restored_tail_float32']=k
    models['restored_tail_float32']=dict(primary=results(a,p,primary),test=results(a,p,test))
    baseline=np.floor(16.876*nominal*a['factor']+.375+1e-7).astype(np.int64)
    models['previous_baseline']=dict(primary=results(a,baseline,primary),test=results(a,baseline,test))
    predictions['previous_baseline']=baseline
    # A timing-independent restriction: ceil(9*k/8) never equals 9*j+1.
    y=a['y'].astype(np.int64);impossible=(y%9)==1
    unreachable=[{k:r[k] for k in ['id','level','title','N','B','I','G','H_target','m','raw_T','nominal_T','local_timing_status']}
                 for i,r in enumerate(rows) if impossible[i]]
    summary=dict(coefficient=COEFFICIENTS,primary_n=int(primary.sum()),test_n=int(test.sum()),
                 unreachable_H_modulo=1,modulo=9,
                 primary_unreachable=int((impossible&primary).sum()),test_unreachable=int((impossible&test).sum()),
                 all_unreachable=int(impossible.sum()),
                 primary_single_roll_unreachable=int((impossible&primary&(a['m']==1)).sum()),
                 primary_no_balloon_unreachable=int((impossible&primary&(a['B']==0)).sum()),
                 target_residues={str(i):int((primary&(y%9==i)).sum()) for i in range(9)},
                 all_targets_integer=bool(np.all(a['y']==y)),
                 supplied_10jiku=dict(N=831,I=1200,B=24,T=1.999998,k=29,H=33,G=1002900))
    repairs=[]
    for i,r in enumerate(rows):
        k=int(8*y[i]//9);d=exact[i][1];at_upper=False;fits=False
        if impossible[i]:change=None
        else:
            cc=Fraction(str(c[i]));lo=Fraction(k)/cc;hi=Fraction(k+1)/cc
            at_upper=d==hi;fits=lo<=d<hi
            change=float(lo-d if d<lo else hi-d if d>=hi else 0)
        repairs.append(dict(id=r['id'],level=r['level'],title=r['title'],primary=bool(primary[i]),
            H=int(y[i]),possible=not bool(impossible[i]),required_k=k if not impossible[i] else None,
            restored_tja_exact=str(exact[i][1]),fits_exact_duration=fits,at_exclusive_upper_boundary=at_upper,
            minimum_change_ms=None if change is None else change*1000))
    summary['exact_restored_minimum_repair_primary']={str(ms):int(sum(q['primary'] and q['minimum_change_ms'] is not None and
         (q['fits_exact_duration'] if ms==0 else abs(q['minimum_change_ms'])<=ms) for q in repairs))
                                                    for ms in [0,.001,.01,.1,1,10,20,50,100]}
    summary['exact_restored_primary_exclusive_boundaries']=sum(q['primary'] and q['at_exclusive_upper_boundary'] for q in repairs)
    save_json(out/'timing_intervals.json',repairs)
    anchors=[]
    for i,r in enumerate(rows):
        if (r['id'],r['level']) not in ANCHORS:continue
        q={k:r[k] for k in ['id','level','title','N','B','I','G','H_target','raw_T','nominal_T','local_roll_total']}
        q['raw_exact']=str(exact[i][0]);q['restored_exact']=str(exact[i][1])
        q['predictions']={name:dict(H=int(p[i]),k=int(ks[name][i]) if name in ks else None) for name,p in predictions.items()}
        q['impossible_for_any_T']=bool(impossible[i]);anchors.append(q)
    save_json(out/'models.json',models);save_json(out/'summary.json',summary)
    save_json(out/'anchors.json',anchors);save_json(out/'unreachable.json',unreachable)
    with (out/'predictions.csv').open('w',encoding='utf-8-sig',newline='') as file:
        fields=['id','level','title','split','local_timing_status','N','B','I','G','H_target','raw_T','nominal_T','H_unreachable']+list(predictions)
        w=csv.DictWriter(file,fieldnames=fields);w.writeheader()
        for i,r in enumerate(rows):
            w.writerow({k:r[k] for k in fields if k in r}|dict(H_unreachable=bool(impossible[i]))|
                       {name:int(p[i]) for name,p in predictions.items()})
    catalog=json.loads((DATA/'song_data.json').read_text())
    selected=[{k:r.get(k) for k in ['id','song_name','song_name_jp','official_id','nijiiro_id']} for r in catalog
              if r.get('id') in [1,245,1165,236,310]]
    save_json(out/'catalog_matches.json',selected)
    example_rows=[]
    for i,r in enumerate(rows):
        if r['N']==831 and r['I']==1200 and r['B']==24:
            example_rows.append({k:r[k] for k in ['id','level','title','N','I','B','G','H_target','m','raw_T','nominal_T','tja_path']}|
                dict(raw_exact=str(exact[i][0]),restored_exact=str(exact[i][1]),
                     predictions={name:int(p[i]) for name,p in predictions.items()}))
    save_json(out/'supplied_example_matches.json',example_rows)
    supplied=[dict(code='10jiku',title='てんぢく2000',local_id=1,level=4,N=831,I=1200,B=24,T=1.999998,G=1002900),
              dict(code='noshou',title='脳漿炸裂ガール',local_id=310,level=4,N=593,I=1680,B=0,T=5.6129065,G=1005740),
              dict(code='noshou',title='脳漿炸裂ガール(裏譜面)',local_id=310,level=5,N=710,I=1400,B=0,T=5.6129065,G=1003500)]
    canonical=json.loads((DATA/'taiko_goku_onis.json').read_text())
    local={(r['id'],r['level']):r for r in canonical if r.get('id') is not None}
    for q in supplied:
        p,k=two_stage(np.array([q['T']]),np.array([COEFFICIENTS[q['level']]]))
        q.update(k=int(k[0]),H=int(p[0]),G_calculated=int(q['N']*q['I']+100*(q['B']+p[0])),
                 local_G=local[q['local_id'],q['level']]['goku_score'])
        q['matches_supplied_G']=q['G_calculated']==q['G']
        q['local_minus_supplied_G']=q['local_G']-q['G']
    linda=[]
    for q in canonical:
        if q.get('id')!=245:continue
        n=q['max_combo'];actual=q['initial_points'];extra=q['goku_score']-n*actual
        minimum=10*(-(-(1_000_000-extra)//(10*n)))
        linda.append(dict(id=245,title=q['title'],level=q['level'],N=n,actual_I=actual,
                          minimum_I_given_observed_bonus=minimum,extra_points=extra,actual_minus_minimum=actual-minimum))
    evidence=dict(provenance='User supplied textual excerpts; original Windows musicinfo.bin not available on this host.',
                  claimed_total_3612_all_match='Not independently reproduced here.',supplied_cases=supplied,
                  kumams=dict(local_id=236,level=4,no_CHN_score_record=True,user_reported_fumen_roll_seconds=.567,
                              local_G=1000190,raw_time_formula_G=1000090),
                  linda_diagnostic=linda,linda_warning='Uses observed local bonus as an inverse consistency diagnostic, not an independent prediction.',
                  correction='The earlier noshou 94/95 contrast uses local targets from a different record set than the supplied CHN 95/95. It does not establish a note-count/mode effect.')
    save_json(out/'supplied_evidence.json',evidence)
    if digest(DATA/'taiko_goku_onis.json')!=before:raise ValueError('canonical data changed')
    save_json(out/'manifest.json',dict(source=str(DATA/'taiko_goku_onis.json'),source_sha256=before,
        script_sha256=digest(Path(__file__)),formula_source='User supplied CHN3209 claim; musicinfo.bin not available in this workspace.',
        notes=['No fitted parameters in the proposed two-stage rule.',
               'Raw TJA and restored-tail durations are distinct hypotheses; not assumed equal to the original binary field.',
               '6/9-decimal rounding is sensitivity analysis, not a repair or a precision recommendation.',
               'All score and TJA files remain unchanged.']))
    print(json.dumps(summary,ensure_ascii=False),flush=True)
    print(json.dumps({name:dict(primary=m['primary'],test=m['test']) for name,m in models.items()},ensure_ascii=False),flush=True)
    print(json.dumps(anchors,ensure_ascii=False),flush=True)
    print(json.dumps(selected,ensure_ascii=False),flush=True)
    write_report(out,models,summary,evidence)


def write_report(out,models,summary,evidence):
    primary=models['restored_tail_float64']['primary'];test=models['restored_tail_float64']['test']
    lines=[
        '国行两阶段取整公式：本地回测与版本对照（2026-11-23）', '',
        '结论',
        '这条公式具有很高参考价值，明显优于此前连续线性拟合，是当前优先候选。',
        '它尚不能直接覆盖本地全部记录，必须区分版本/来源差异、原始统计时长与数学上不可达的目标。',
        '用户报告 CHN3209 的 3612 张单人谱面全部匹配；这里没有该 Windows 二进制文件，',
        '没有独立复现这一全量声明。已对用户给出的 3 条完整记录逐条核算，均吻合。', '',
        '公式与实现',
        'c={简单:6, 普通:7.5, 困难:10, 鬼:15, 里:15}',
        'k=floor(T*c)',
        'H=ceil(9*k/8)=(9*k+7)//8  （k 为非负整数）',
        'I_hat=10*ceil((1000000-100*(B+H))/(10*N))',
        'G=N*I+100*(B+H)',
        '检验极线时分别使用真实 I 和预测 I，避免把“已知初值下匹配极线”说成初值也被正确预测。',
        '15*9/8=16.875，正好解释旧拟合的 16.876；其余难度的比例也对应。',
        '不得把两次取整合并为一次，不应在 floor 前随意加 epsilon 或四舍五入。', '',
        '本地数据口径',
        '目标固定为 taiko_goku_onis.json；不修改、替换任何本地初值或极线。',
        '沿用结构性排除和本地时长一致门槛：主集 2785 张有黄条谱面，旧留出 514 张。',
        '没有用误差挑选样本。其余 377 张时长不一致谱面只作完整诊断。',
        '本地记录是混合来源缓存，检验的是对这些记录的兼容性，不代表统一版本的实机重新测量。',
        '本轮公式参数来自用户提供的外部规则，无重新拟合；旧留出仍是探索性样本。', '',
        '时长口径',
        'raw：直接求和 TJA 的 5/6 到 8 的时间。',
        'restored：D=Σ(t_j+5/BPM_end_j)，沿用上一轮的尾部补偿。',
        'rational：按 TJA 文本中的 BPM、拍数、DELAY 用有理数计算精确逻辑时长。',
        '有理数精确只消除本分析的累加误差，不代表游戏原始浮点字段应被改成这个数。',
        'float32 与 6/9 位小数处理只作为精度敏感性对照，不选择其中命中最高者冒充机制。', '',
        '同一留出集的结果：极线命中（使用本地实际初值） / 初值命中',
    ]
    labels={'previous_baseline':'旧式连续拟合','tja_raw_float64':'两阶段 + 原始 TJA 时长',
            'restored_tail_float64':'两阶段 + 尾部补偿，float64',
            'restored_tail_rational':'两阶段 + 尾部补偿，精确有理数',
            'restored_tail_float32':'两阶段 + 尾部补偿，float32',
            'restored_tail_rounded_6dp':'两阶段 + 尾部补偿，四舍五入 6 位（仅敏感性）'}
    for name,label in labels.items():
        m=models[name];v=m['test'];p=m['primary']
        lines.append(f"{label}：留出 {v['G_actual_I']['exact']}/514、{v['I']['exact']}/514；主集极线 {p['G_actual_I']['exact']}/2785。")
    lines += ['',
        '两阶段 + 尾部补偿（不加 epsilon）留出极线 461/514=89.69%，旧式 351/514=68.29%。',
        '留出初值 511/514=99.42%，旧式 508/514=98.83%。',
        '主集极线 2525/2785=90.66%，初值 2773/2785=99.57%。',
        '这已经是明显提升，但不等同于能精确恢复所有游戏内部统计时长。', '',
        '直接核对用户提供的记录',
        '10jiku 的 N=831、I=1200、B=24、G=1002900 与本地「てんぢく2000」鬼完全对应。',
        '它的 TJA 原始黄条总长是 17/9 秒，加回四段尾部后精确为 2 秒。',
        '用户给出的游戏字段却为 1.999998 秒：floor(T*15)=29，H=33，匹配本地极线。',
        '若换成理想的 2 秒，k=30、H=34，会多 100 分。这说明微秒级原始值必须保留。',
        'noshou 表里：用户给出的内部总长均为 5.6129065 秒；TJA 补偿后是 174/31 秒。',
        '二者仅差约 +3.274 微秒，支持“游戏字段接近加回尾部的时长”这一口径。',
        '两谱均得到 k=84、H=95；国行表极线 1005740、里极线 1003500。',
        '本地表极线仍是 1005640，比国行记录少 100；里谱相同。',
        '因此撤回“这组 94/95 差异支持物量或表里模式参与”的推断。',
        '已核实黄条物理条件相同，但不同来源/版本的目标未必相同；不能把记录差异当成机制差异。',
        '尚未判定本地表谱值属于日版规则差异、历史值还是观测误差，维持本地原值。', '',
        '与时间精度无关的 6 条冲突',
        '写 k=8q+r，0<=r<8，则 ceil(9k/8)=9q+{0,2,3,4,5,6,7,8}。',
        '因此 H 模 9 余 1（1、10、19、28……）在该公式下不可达。',
        '2785 张主集仅 6 张出现该余数，其他余数每类 303～388 张；这也是两阶段规则的有力线索。',
    ]
    for r in json.loads((out/'unreachable.json').read_text()):
        lines.append(f"{r['title']} / level {r['level']}：H={int(r['H_target'])}，本地极线={r['G']}。")
    lines += [
        '这些冲突全部保留，没有为了提升命中率而剔除或改写。无论怎样调整 T，都无法产生这些 H。',
        'kumams 不在用户这份国行评分表中；567ms 是用户报告的谱面黄条时长，',
        '不是已读取的 musicinfo 总时长字段。它不能反证 CHN3209 的 3612 条内部一致性。',
        '但它确实阻止我们把当前公式直接称为所有版本、所有曲目的通式。', '',
        '精度诊断',
        f"按精确 TJA 补偿时长直接预测，主集命中 {models['restored_tail_rational']['primary']['H']['exact']} 张。",
        f"其中另有 {summary['exact_restored_primary_exclusive_boundaries']} 张正落在目标区间的上开边界：必须严格减小时间，不能算作原本命中。",
        'timing_intervals.json 中的变动量仅是逆向核查提示，不是应当写回谱面或游戏字段的修正。', '',
        'linda 的初值例外旁证',
        '用本地リンダリンダ已有极线反推附加分，再检查达到百万所需的最小初值：',
    ]
    for r in evidence['linda_diagnostic']:
        lines.append(f"level {r['level']}：实际 {r['actual_I']}，最小 {r['minimum_I_given_observed_bonus']}，差 {r['actual_minus_minimum']}。")
    lines += [
        '本地同样是简单、普通、鬼高 10 分，困难不多加，与用户报告的三种例外一致。',
        '这是使用既有目标的逆向一致性检查，不计入前述预测命中率；这些谱面因结构问题未纳入主回测。', '',
        '后续优先级',
        '优先取同版本 musicinfo 原始总时长/初值/极线字段核对，再定位 6 条不可达记录。',
        '不再优先扩大 BPM、物量、SCROLL 的经验拟合；原始内部统计值是目前最大的缺口。',
        '若做通用估算，应明确标注版本与统计时长来源，并保留已知本地记录作为优先值。', '',
        '复现',
        'bash scripts/memory/run_qa.sh /usr/bin/python3 scripts/research/goku_two_stage_backtest.py',
        '没有修改生产分数、TJA、数据库、页面或部署。',
    ]
    (out/'report.txt').write_text('\n'.join(lines)+'\n')
    destination=Path('/home/sigaer/taiko/taiko-forum/docs/research/goku-two-stage-20261123')
    destination.mkdir(parents=True,exist_ok=True);destination.chmod(0o755)
    for name in ['report.txt','models.json','summary.json','anchors.json','unreachable.json','predictions.csv',
                 'timing_intervals.json','supplied_evidence.json','supplied_example_matches.json','manifest.json']:
        shutil.copyfile(out/name,destination/name);(destination/name).chmod(0o644)


if __name__=='__main__':main()
