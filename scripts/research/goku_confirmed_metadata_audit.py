#!/usr/bin/env python3
"""User-confirmed identical official rolls with differing rendaTime fields.

This treats the user's same-version chart confirmation as evidence. It does not
reclassify these pairs as bad TJAs to rescue a physical-time-only hypothesis.
Run via scripts/memory/run_qa.sh. Source TJAs and business records are read-only.
"""
from __future__ import annotations
import collections
from fractions import Fraction as F
import importlib.util
import json
from pathlib import Path
import sys

from goku_formula_backtest import COURSES, digest, read_tja
from goku_internal_time_backtest import FIELDS, LEVELS, read_csv, save_csv, save_json
from goku_local_constraints import DATA, TJAS
from goku_bpm_backtest import PARSER
from goku_endpoint_patterns import COEFF, hit

ROOT=Path(__file__).resolve().parents[2]
OUT=ROOT/'docs/research/goku-confirmed-metadata-20261123'
CONFIRMED={719:[1,2,3],641:[2,3]}


def ceil_initial(n,b,h):
    return 10*(-(-(1_000_000-100*(b+h))//(10*n)))


def main():
    OUT.mkdir(parents=True,exist_ok=True)
    source=ROOT/'国行CHN3209_曲目内部精确连打秒数.csv'
    times={int(r['uniqueId']):r for r in read_csv(source)}
    local={(r['id'],r['level']):r for r in json.loads((DATA/'taiko_goku_onis.json').read_text()) if r.get('id') is not None}
    comparisons={(int(r['id']),int(r['level'])):r for r in read_csv(ROOT/'docs/research/goku-endpoints-20261123/comparisons.csv')}
    previous={(int(r['id']),int(r['level'])):r for r in read_csv(ROOT/'docs/research/goku-48th-20261123/all_comparisons.csv')}
    spec=importlib.util.spec_from_file_location('confirmed_metadata_tja',PARSER)
    parser=importlib.util.module_from_spec(spec);sys.modules[spec.name]=parser;spec.loader.exec_module(parser)
    hashes={str(source):digest(source),str(DATA/'taiko_goku_onis.json'):digest(DATA/'taiko_goku_onis.json')}
    cases=[];details=[]
    for sid,levels in CONFIRMED.items():
        path=TJAS/previous[sid,3]['tja_path']
        hashes[str(path)]=digest(path)
        if hashes[str(path)]!=previous[sid,3]['tja_sha256']: raise ValueError('TJA changed')
        text=read_tja(path)
        parsed=parser.parse_tja_roll_metadata(text)
        common=F(times[sid][FIELDS[2]])
        source_bpm=parser._find_global_bpm(text.splitlines())
        beat=F(int((F(60_000_000)/F(str(source_bpm))+F(1,2))//1),1_000_000)
        balloon_signatures={}
        for level in range(1,5):
            r=local[sid,level]; t=F(times[sid][FIELDS[level-1]])
            q=parsed[COURSES[level-1]]
            bs=q['balloon_events']
            n,initial,b,g=r['max_combo'],r['initial_points'],r['balloon_hits'],r['goku_score']
            if b!=sum(x['required_hits'] for x in bs): raise ValueError('Balloon count mismatch')
            internal_h=hit(t,level)
            common_h=hit(common,level)
            actual_h=F(g-n*initial,100)-b
            k=int(8*actual_h//9)
            if F((9*k+7)//8)!=actual_h: raise ValueError('Unreachable H in confirmed case')
            lo=F(k)/COEFF[level];hi=F(k+1)/COEFF[level]
            balloon_signatures[level]=[(x['type'],x['start'],x['end']) for x in bs]
            cases.append(dict(id=sid,title=r['title'],level=level,difficulty=LEVELS[level-1],
                user_confirmed_equal_rolls=level in levels,
                N=n,I=initial,B=b,G=g,balloon_count=len(bs),balloon_required=';'.join(str(x['required_hits']) for x in bs),
                balloon_total_seconds=sum(x['duration'] for x in bs),
                internal_time_text=str(t),internal_seconds=float(t),
                same_roll_hard_reference_seconds=float(common),
                internal_minus_reference_seconds=float(t-common),internal_minus_reference_beats=str((t-common)/beat),
                H_local=str(actual_h),H_internal=internal_h,
                required_time_lower=str(lo),required_time_upper_exclusive=str(hi),
                G_internal=n*initial+100*(b+internal_h),I_min_internal=ceil_initial(n,b,internal_h),
                H_common_time=common_h,G_common_time=n*initial+100*(b+common_h),I_min_common_time=ceil_initial(n,b,common_h),
                G_common_minus_local=n*initial+100*(b+common_h)-g,
                tja_raw_seconds=previous[sid,level]['raw_tja_seconds'],
                prior_compensated_H=comparisons[sid,level]['all_48th_nearest_us_H']))
            details.append(dict(id=sid,level=level,title=r['title'],rolls=q['rolls'],balloons=bs,
                branch=q.get('branching'),warnings=q.get('warnings'),path=str(path)))
        print('BALLOON_SIGNATURES',sid,json.dumps(balloon_signatures,ensure_ascii=False))
    # Same-kind controlled families: test a universal Easy/Normal +2-beat rule
    # on existing matched pairs, selecting controls using TJA features only.
    roll_features=read_csv(Path('/var/tmp/taiko-goku-endpoints-20261123/rolls.csv'))
    rolls=collections.defaultdict(list)
    for r in roll_features: rolls[int(r['id']),int(r['level'])].append(r)
    controls=[]
    for (sid,lev),rs in rolls.items():
        if lev not in (1,2) or (sid,3) not in rolls: continue
        hs=rolls[sid,3]
        fields=['start','end','duration','segments','type','start_gogo','end_gogo','start_scroll','end_scroll']
        sig=lambda qq:tuple(tuple(q[k] for k in fields) for q in qq)
        if sig(rs)!=sig(hs): continue
        bpms={F(q['end_bpm']) for q in rs}
        if len(bpms)!=1: continue
        bpm=next(iter(bpms)); beat=F(int((60_000_000/bpm+F(1,2))//1),1_000_000)
        low=F(times[sid][FIELDS[lev-1]]); high=F(times[sid][FIELDS[2]])
        delta=(low-high)/beat
        controls.append(dict(id=sid,title=comparisons[sid,lev]['title'],level=lev,
            low_time=float(low),hard_time=float(high),difference_beats=float(delta),
            within_1ms_zero=abs(low-high)<=F(1,1000),within_1ms_two_beats=abs(low-high-2*beat)<=F(1,1000)))
    confirmed=[r for r in cases if r['user_confirmed_equal_rolls']]
    intersections=[]
    for sid in CONFIRMED:
        group=[r for r in confirmed if r['id']==sid]
        lower=max(F(r['required_time_lower']) for r in group)
        upper=min(F(r['required_time_upper_exclusive']) for r in group)
        intersections.append(dict(id=sid,lower=str(lower),upper_exclusive=str(upper),nonempty=lower<upper))
    result=dict(confirmation=dict(source='User message in this conversation',
        statement='这两组同版官方谱的逐段黄条长度确实完全一致',groups=CONFIRMED),
        confirmed_charts=len(confirmed),internal_formula_G_matches=sum(r['G_internal']==r['G'] for r in confirmed),
        common_time_G_matches=sum(r['G_common_time']==r['G'] for r in confirmed),
        controls=dict(n=len(controls),zero=sum(r['within_1ms_zero'] for r in controls),
            plus_two=sum(r['within_1ms_two_beats'] for r in controls)),cases=cases,
        common_time_interval_intersections=intersections)
    save_json(OUT/'summary.json',result);save_json(OUT/'long_notes.json',details)
    save_csv(OUT/'cases.csv',cases);save_csv(OUT/'difficulty_controls.csv',controls)
    save_json(OUT/'confirmation.json',result['confirmation'])
    lines=['已确认同版同黄条：内部计分时长与实际时长的区别（2026-11-23）','',
        '新增证据：用户已确认SORA-VII简单/普通/困难、VICTORIA普通/困难的同版官方谱逐段黄条长度完全一致。',
        '这些对照不再归因为TJA不准确或版本不同。确认的是组内相同，未另行假定绝对物理秒数。','',
        '结论：rendaTime不能被普遍解释为实际可击打黄条时间的简单求和。',
        '使用每谱内部rendaTime的两阶段计分公式，在这5张谱面与本地极分数全部一致。',
        '但固定难度系数配共同物理时长的模型无法同时解释同组各难度；逆推的允许时长区间不相交。','',
        'H=(G-N*I)/100-B，先由本地配点、极分数及TJA气球打数独立求出H；没有用内部时长求H。',
        '再检验H=ceil(9*floor(c*T)/8)。令k=floor(8*H/9)，可行T区间为[k/c,(k+1)/c)。',
        '这一步不依赖48分音补尾假设，也不假定困难内部时长就是真实物理时长。','']
    for r in confirmed:
        lo=F(r['required_time_lower']);hi=F(r['required_time_upper_exclusive'])
        lines.append(f"{r['title']} {r['difficulty']}：N={r['N']}, I={r['I']}, B={r['B']}, G={r['G']}, H={r['H_local']}；T∈[{float(lo):.9f},{float(hi):.9f})秒；内部T={r['internal_seconds']}秒。")
    lines+=['','排查结果',
        '同黄条低难度/困难且黄条结束BPM一致的99组本地对照：96组内部时长差在1ms内为零，3组多两拍，正是这两首涉及的3组。',
        '因此不支持普遍的“简单/普通加两拍”修正。99组是已有数据上的探索性对照，其余对照没有逐一人工核实。',
        'VICTORIA普通/困难的4个气球起止、数量和总时长也相同，所需打数49/61不同。因此气球总时长或数量单独不能解释它。',
        'SORA-VII简单/普通比困难多1个气球，该气球原始时长5拍；内部黄条时长差为2拍，并非简单把新增气球全长计入。',
        'VICTORIA第3气球恰长2拍，数值上等于内部字段差，但同一气球也出现在困难谱中；这只是定位线索，不能据此确立计数规则。','',
        '尚未确定的机制',
        '可能是内部统计包含额外项，也可能是独立维护/沿用的计分元数据与当前谱面实际长度不一致。',
        '两组证据不能区分这些原因，也不能推出某个BPM、气球打数或物量修正公式。',
        '本地分数虽与内部字段逐谱一致，但尚未读取同版原始shinutiScore字段；一致性与来源独立性应区分。',
        '下一步最能区分原因的是rendaTime生成逻辑，或同版谱面二进制的类型/长度字段与曲目表的逐条对照。','',
        '复现：bash scripts/memory/run_qa.sh /usr/bin/python3 scripts/research/goku_confirmed_metadata_audit.py']
    (OUT/'report.txt').write_text('\n'.join(lines)+'\n')
    for path,h in hashes.items():
        if digest(Path(path))!=h: raise ValueError('Source changed during audit')
    save_json(OUT/'manifest.json',dict(source_sha256=hashes,script_sha256=digest(Path(__file__)),
        physical_time_scope='User confirms equality between same-version charts, not a numerical absolute duration. Hard rendaTime is a reference, not an independently measured physical duration.'))
    print(json.dumps(result,ensure_ascii=False,indent=2))
    print('BALLOONS',json.dumps(details,ensure_ascii=False))


if __name__=='__main__': main()
