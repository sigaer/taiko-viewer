#!/usr/bin/env python3
"""Summarize controlled Goku experiments without refitting or changing inputs."""
from __future__ import annotations
import argparse
import collections
import csv
import itertools
import json
from pathlib import Path
import shutil

import numpy as np

from goku_controlled_experiments import ANCHORS, compact, matched, signature
from goku_formula_backtest import digest
from goku_bpm_backtest import arrays, metrics, save_json


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--input',type=Path,default=Path('/var/tmp/taiko-goku-controls-20261123'))
    parser.add_argument('--output',type=Path,default=Path('/home/sigaer/taiko/taiko-forum/docs/research/goku-controls-20261123'))
    args=parser.parse_args();src=args.input;out=args.output;out.mkdir(parents=True,exist_ok=True)
    rows=json.loads((src/'primary_features.json').read_text())
    models=json.loads((src/'controlled_models.json').read_text())
    group_data=json.loads((src/'matched_groups.json').read_text())
    a=arrays(rows);idx={(r['id'],r['level']):i for i,r in enumerate(rows)}
    predictions={};cv={}
    with (src/'predictions.csv').open(encoding='utf-8-sig') as file:
        for r in csv.DictReader(file):
            name=r['model'];i=idx[int(r['id']),int(r['level'])]
            if name not in predictions:
                predictions[name]=np.full(len(rows),np.nan);cv[name]=np.full(len(rows),np.nan)
            predictions[name][i]=int(r['prediction']);cv[name][i]=int(r['cv_prediction'])
    if set(models)!=set(predictions) or any(np.isnan(v).any() for v in cv.values()):
        raise ValueError('incomplete prediction data')
    baseline=cv['timing_baseline'];correct=baseline==a['y']
    constant=np.array([abs(r['bpm_min']-r['bpm_max'])<1e-6 for r in rows])
    simple=constant & (a['m']==1)
    pure=simple & (a['B']==0)
    masks={'all':np.ones(len(rows),dtype=bool),'constant_bpm':constant,
           'single_roll_constant_bpm':simple,'single_roll_constant_bpm_no_balloon':pure,
           'oni':np.array([r['level']==4 for r in rows]),'ura':np.array([r['level']==5 for r in rows])}
    comparisons={}
    for name,p in cv.items():
        now=p==a['y']
        comparisons[name]=dict(gained=int((now&~correct).sum()),lost=int((~now&correct).sum()),
            cohorts={k:metrics(a,p,m) for k,m in masks.items()},
            verified=[dict(id=r['id'],level=r['level'],title=r['title'],H=int(r['H_target']),
                           prediction=int(predictions[name][i]),cv_prediction=int(p[i]))
                      for i,r in enumerate(rows) if (r['id'],r['level']) in ANCHORS])
    save_json(out/'comparisons.json',comparisons)
    # Count informative contrasts, not merely groups containing duplicate charts.
    controls=['level','bpm','timing','size','gogo','B','N','start']
    contrast_summary={}
    constant_rows=[r for r in rows if abs(r['bpm_min']-r['bpm_max'])<1e-6]
    for treatment in ['size','gogo','B','N','start']:
        g=matched(constant_rows,[k for k in controls if k!=treatment])
        informative=[]
        buckets=collections.defaultdict(list)
        for r in constant_rows:
            buckets[signature(r,[k for k in controls if k!=treatment])].append(r)
        for rs in buckets.values():
            for r,s in itertools.combinations(rs,2):
                if signature(r,[treatment])!=signature(s,[treatment]):
                    informative.append([compact(r),compact(s)])
        contrast_summary[treatment]=dict(held_fixed=g['controls'],groups=g['groups'],informative_pairs=informative)
    save_json(out/'strict_contrasts.json',contrast_summary)
    verified=[compact(r) for r in rows if (r['id'],r['level']) in ANCHORS]
    save_json(out/'verified_pairs.json',dict(
        evidence=[dict(ids=[[1165,4],[236,4]],scope='User confirmed both yellow-roll durations are correct.',date='2026-11-23'),
                  dict(ids=[[310,4],[310,5]],scope='User confirmed the six roll durations, positions, sizes and GOGO states match between Oni and Ura.',date='2026-11-23')],
        charts=verified))
    fields=['model','test_n','test_H_exact','test_I_exact','cv_n','cv_H_exact','cv_I_exact','cv_H_mae','cv_gain','cv_loss','rate','offset','coefficient']
    with (out/'models.csv').open('w',encoding='utf-8-sig',newline='') as file:
        writer=csv.DictWriter(file,fieldnames=fields);writer.writeheader()
        for name,m in models.items():
            writer.writerow(dict(model=name,test_n=m['test']['H']['n'],test_H_exact=m['test']['H']['exact'],
                test_I_exact=m['test']['I']['exact'],cv_n=m['grouped_cv']['H']['n'],cv_H_exact=m['grouped_cv']['H']['exact'],
                cv_I_exact=m['grouped_cv']['I']['exact'],cv_H_mae=m['grouped_cv']['H']['mae'],
                cv_gain=comparisons[name]['gained'],cv_loss=comparisons[name]['lost'],
                rate=m['params'][0],offset=m['params'][1],coefficient=m['params'][2]))
    selected=['timing_baseline','big_roll_duration','balloon_hits','note_count','ura_mode',
              'big_note_fraction','tail_times_scroll','predicted_initial_surplus','predicted_tenjo_remainder']
    columns=['id','level','title','N','B','I','G','H_target','raw_T','nominal_T','m','duration_evidence','tja_path']
    with (out/'chart_comparisons.csv').open('w',encoding='utf-8-sig',newline='') as file:
        writer=csv.DictWriter(file,fieldnames=columns+[name+'_cv' for name in selected]);writer.writeheader()
        for i,r in enumerate(rows):
            writer.writerow({k:r[k] for k in columns}|{name+'_cv':int(cv[name][i]) for name in selected})
    for name in ['cohorts.json','controlled_models.json','matched_groups.json']:
        shutil.copyfile(src/name,out/name)
    save_json(out/'manifest.json',dict(experiment=json.loads((src/'manifest.json').read_text()),
              diagnostics_script_sha256=digest(Path(__file__)),
              artifacts={name:digest(src/name) for name in ['primary_features.json','controlled_models.json','predictions.csv','matched_groups.json']},
              inference='Exploratory matched observational comparisons, not randomized experiments. No production writes.'))
    lines=[
        '极线控制变量对照研究（2026-11-23）', '',
        '后续更正（2026-11-23，同版本字段证据）',
        '用户随后提供 CHN3209 的 noshou 原始总时长：表里均为 5.6129065 秒，',
        '对应两阶段取整后的 H 均为 95，国行表鬼极线为 1005740，里鬼为 1003500。',
        '本报告使用的本地表鬼值 1005640 与该国行记录差 100 分，里鬼相同。',
        '因此，下面的 94/95 对照不能继续作为物量、表里模式或普通音符参与计算的证据；',
        '它首先是不同来源/版本目标记录的差异。核实黄条条件不等于目标版本已经对齐。',
        '本报告历史回测与本地原值保留；新公式验证见 ../goku-two-stage-20261123/report.txt。', '',
        '本轮结论',
        '已建立固定黄条条件的对照，尚未得到稳定提升预测精度的新规则。',
        '用户确认的两组对照表明：时长和 BPM 不足以唯一决定黄条预算；若表里使用同一规则，',
        '再加入大小、GOGO、位置、SCROLL 和气球仍不足以解释全部对照。',
        '这些是必要条件方面的约束，并不能直接认定某个剩余变量就是原因。', '',
        '数据和证据等级',
        '目标始终取本地 taiko_goku_onis.json；没有用 Wiki 覆盖本地目标。',
        '主集 2785 张，本地时长记录一致。377 张不一致者排除，未按拟合误差筛数据。',
        '固定全曲 BPM 1800 张；其中单黄条 232 张，单黄条且无气球 85 张。',
        '只有以下 4 张的指定黄条条件得到用户核实；其余是本地一致候选，不能统称全部已验证正确。',
        '旧按歌曲留出集 514 张已经用于过探索；本轮另外做 4 折分组交叉验证。',
        '交叉验证将同曲难度、恒 BPM 下同难度同黄条时长序列的跨曲样本放在同组。',
        '每折重拟合基线和修正参数；未把真实初值、极线或由它们推导的残差作为预测输入。',
        '该交叉验证仍属探索性证据，不是全新的外部确认集。', '',
        '已核实对照 1',
        'Space-Time Emergency 鬼：N=558，B=138，I=1770，G=1002560，H=11。',
        'くまもとサプライズ！鬼：N=371，B=12，I=2690，G=1000190，H=10。',
        '固定：同为鬼谱、BPM 150、单条 17/30 秒黄条、非 GOGO；后续音符间隔也同为约 0.233333 秒。',
        '仍变化：小/大黄条，气球量，物量，星级，位置，SCROLL 2.7/1，前音符间隔 0.1/0.2 秒等。',
        '因此不能把这一对当成只改变大小黄条的实验。', '',
        '已核实对照 2',
        '脳漿炸裂ガール 表：N=593，I=1680，G=1005640，B=0，H=94。',
        '脳漿炸裂ガール 里：N=710，I=1400，G=1003500，B=0，H=95。',
        '固定：同一首歌、BPM 155、六条小黄条；每条起止、大小及 GOGO 状态相同；无气球。',
        '本地两谱 SCROLL 均为默认 1、版本记录均为 AC16.1.0。',
        '仍变化：表/里模式、星级 8/9、物量及普通音符分布、初值。',
        '所以“只用黄条自身属性和气球”的表里共用确定性规则不能解释 94/95；',
        '但这一对不能独自区分表里模式、星级、物量、音符分布或计分取整。', '',
        '严格匹配的覆盖范围',
        '恒 BPM 子集里，同难度、同 BPM、逐条黄条时长序列相同的跨曲对照仅 16 组 / 32 张。',
        '其中 15 组 H 一致，唯一不一致者为 Space-Time Emergency / くまもとサプライズ！。',
        '进一步固定大小与 GOGO 后剩 9 组；再固定气球和物量，只剩 3 组相同谱面结构的关联曲。',
        '这 3 组也没有大小、气球、物量或位置的有效变化，不能用于估计这些变量的独立效应。',
        '同曲表里、黄条时间/位置/大小/GOGO/气球全相同的恒 BPM 对照有 8 组，均无气球。',
        '8 组的 N 均不同，其中 7 组 H 不变，只有脳漿炸裂ガール相差 1。',
        '这削弱了“物量改变就固定加减一打”的简单解释，但没有排除小幅或非线性作用。', '',
        '统一模型检验',
        '基线：D=Σ(t_j+5/BPM_end_j)，X=a*D，H=floor(r*X+c)。',
        'a：简单 0.4、普通 0.5、困难 2/3、鬼及里 1。训练拟合 r=16.876，c=0.375。',
        'I=10*ceil((1000000-100*(B+H))/(10*N))，G=N*I+100*(B+H)。',
        '一变量修正：H=floor(r*X+c+β*z)。变量缩放和全部参数网格见脚本。',
        '每项重新选择 r/c/β；采用训练命中优先、MAE 次优的交替网格搜索，非全局最优保证。',
        '以下列出旧留出 H 命中 / 514；分组交叉验证 H 命中 / 2785；初值旧留出命中。',
    ]
    names={'timing_baseline':'基线','big_roll_duration':'大黄条时长','big_roll_count':'大黄条数量',
           'gogo_roll_duration':'GOGO 黄条时长','balloon_hits':'气球总打数','balloon_count':'气球个数',
           'balloon_duration':'气球总时长','note_count':'物量','star_level':'星级','ura_mode':'表里模式',
           'note_density':'平均密度','big_note_fraction':'普通音符中的大音符比例','gogo_note_fraction':'GOGO 音符比例',
           'roll_count':'黄条数量','roll_position':'平均起始位置','previous_note_gap':'前音符间隔',
           'next_note_gap':'后音符间隔','notes_before_roll':'黄条前一秒物量','notes_after_roll':'黄条后一秒物量',
           'scroll_tail':'SCROLL 尾部线性修正','header_bpm':'头部 BPM','local_bpm':'黄条局部 BPM','global_bpm':'全曲 BPM',
           'predicted_initial_surplus':'预测初值的取整余量','predicted_tenjo_remainder':'预测天井除以 100 的余数',
           'tail_times_scroll':'尾部补偿乘 SCROLL','tail_divided_scroll':'尾部补偿除 SCROLL','tail_from_tja_slot':'尾部按 TJA 结束格长度'}
    for name,m in models.items():
        lines.append(f"{names[name]}：{m['test']['H']['exact']}；{m['grouped_cv']['H']['exact']}；{m['test']['I']['exact']}。")
    lines += ['',
        'SCROLL 候选能解释 11/10，但扩大验证后下降：旧留出从 351 降至 328，CV 从 1891 降至 1756。',
        '大音符比例在旧留出多中 4 张（355），CV 却少中 6 张（1885）。物量旧留出多 1，CV 少 4。',
        '因此目前没有稳定证据支持这些具体的线性修正，不能据此声称这些变量绝对无关。',
        '预测初值取整实验只使用每折预测的初值，不使用本地真实 I；避免把目标间接泄漏进输入。',
        'TJA 结束格长度是编码方式诊断，同一谱面可以用不同分辨率编码，不能直接当作游戏机制。', '',
        '下一步最有辨识力的证据',
        '1. 在已核实两组上要求候选同时解释 11/10 和 94/95；只解释第一组不足以接受。',
        '2. 同曲表里对照优先补核：ギガンティックO.T.N、ラブユー☆どんちゃん、共奏鼓祭、春遊等。',
        '   它们能限制物量和星级效应，完整条件见 matched_groups.json。',
        '3. 若出现只改普通音符、保持黄条完全相同的实机谱面版本，记录改版前后 I/G；',
        '   若只有本地 TJA 改写而没有对应实机目标，不能作为新的控制实验结果。',
        '4. 继续研究表里模式、音符分布及中间取整的非线性组合，需要跨歌曲验证，避免按曲补丁。', '',
        '复现',
        'bash scripts/memory/run_qa.sh /usr/bin/python3 scripts/research/goku_controlled_experiments.py --fit',
        'bash scripts/memory/run_qa.sh /usr/bin/python3 scripts/research/goku_controlled_diagnostics.py',
        '未修改任何分数线、TJA、页面、数据库或部署。',
    ]
    (out/'report.txt').write_text('\n'.join(lines)+'\n')
    print(json.dumps(dict(models=len(models),rows=len(rows),verified=len(verified),
          strict_informative={k:len(v['informative_pairs']) for k,v in contrast_summary.items()},
          output=str(out)),ensure_ascii=False))
    print(json.dumps({k:dict(gain=v['gained'],loss=v['lost'],pure=v['cohorts']['single_roll_constant_bpm_no_balloon']['H'])
                      for k,v in comparisons.items() if k in selected},ensure_ascii=False))


if __name__=='__main__':main()
