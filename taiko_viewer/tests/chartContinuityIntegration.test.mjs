import {qaTempPrefix} from './fixtures/qaPaths.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {importGrowthModule} from '../scripts/performance/growth-module-loader.mjs';
const row=(id,day,extra={})=>({song_no:id,level:4,high_score:900000+day*100,stage_cnt:day,update_datetime:`2026-01-0${day} 12:00:00`,highscore_datetime:`2026-01-0${day} 12:00:00`,...extra});
async function replay(entries, check) {
  const root=await mkdtemp(qaTempPrefix('chart-continuity-')),id='990000000000000003';
  try {
    await mkdir(resolve(root,id));
    for(let i=0;i<entries.length;i++) {
      const entry=entries[i];
      await writeFile(resolve(root,id,`data_2026010${i+1}_130000.json`),JSON.stringify({songs:entry.songs,...(entry.removed?{songs_removed:entry.removed}:{}),_meta:{full:entry.full??true,ts:`2026-01-0${i+1} 13:00:00`,writer_source:'wahlap',source_account:id,...entry.meta}}));
    }
    const loader=await importGrowthModule('server/services/growth-history/evidence.ts',{userdataDir:root});
    const evidence=await loader.loadGrowthScoreEvidence(id);
    assert.equal(evidence.invalidFiles,0);
    const daily=await importGrowthModule('utils/dailyProgress.ts');
    const project=await importGrowthModule('utils/growthHistory.ts');
    const days=daily.deriveProgressForRange(entries.at(-1).songs,evidence.snapshots,'2026-01-01','2026-01-06',song=>`Synthetic ${song.song_no}`);
    await check(evidence,days,project.projectScoreFacts(1,1,days));
  } finally {await rm(root,{recursive:true,force:true});}
}
for(const cause of ['manual','counter-regression']) test(`affected chart requires its own authoritative baseline after ${cause}`,async()=>{
  const bad=cause==='manual'?row(1,2,{high_score:999999}):row(1,2,{stage_cnt:0});
  await replay([
    {songs:[row(1,1),row(2,1)]},
    {full:false,songs:[bad],meta:{writer_source:cause==='manual'?'manual-score':'wahlap'}},
    {full:false,songs:[row(1,3),row(2,3)]},
    {full:false,songs:[row(1,4),row(2,4)]},
  ],(e,days,facts)=>{
    assert.equal(e.snapshots[1].chartExclusions['1:4'],cause);
    assert.equal(e.observations[1].evidenceLevel,'L0');
    assert.equal(e.observations[1].excludedReason,cause);
    assert.equal(e.snapshots[2].chartExclusions['1:4'],'discontinuity-baseline');
    assert.equal(e.snapshots[2].chartExclusions['2:4'],undefined);
    assert.equal(facts.some(f=>f.songId===1&&f.temporal.attributedDay==='2026-01-03'),false);
    assert.ok(facts.some(f=>f.songId===2&&f.type==='score-pb'&&f.temporal.attributedDay==='2026-01-03'));
    const resumed=facts.find(f=>f.songId===1&&f.type==='score-pb'&&f.temporal.attributedDay==='2026-01-04');
    assert.equal(resumed.before,900300);assert.equal(resumed.after,900400);
    assert.equal(resumed.evidence.provenance.factPolicyRevision,'observation-chart-continuity-v7');
  });
});
for(const change of [{writer_source:'hiroba'},{source_account:'other-synthetic'},{merge_topology:['other-synthetic']}]) test(`authoritative identity change remains global: ${JSON.stringify(change)}`,async()=>{
  await replay([{songs:[row(1,1),row(2,1)]},{songs:[row(1,2),row(2,2)],meta:change}],(e,days,facts)=>{
    assert.equal(e.snapshots[1].excludedReason,'source-switch');
    assert.equal(days[1].attendance,'unknown');
    assert.equal(facts.some(f=>f.temporal.attributedDay==='2026-01-02'),false);
  });
});
for(const scope of [{source_account:'other-synthetic'},{merge_topology:['other-synthetic']}]) test(`import recovery cannot compare a different account scope: ${JSON.stringify(scope)}`,async()=>{
  await replay([
    {songs:[row(1,1)]},
    {full:false,songs:[row(1,2)],meta:{writer_source:'web-score-import',...scope}},
    {full:false,songs:[row(1,3)]},
  ],(e,days,facts)=>{
    assert.equal(e.snapshots[2].chartExclusions['1:4'],'discontinuity-baseline');
    assert.equal(facts.some(f=>f.temporal.attributedDay==='2026-01-03'),false);
  });
});
for(const source of ['unknown','web-score-import','repair-job']) test(`untrusted batch ${source} cannot become an event; a later dated PB recovers where supported`,async()=>{
  await replay([
    {songs:[row(1,1),row(2,1)]},
    {full:false,songs:[row(1,2)],meta:{writer_source:source}},
    {full:false,songs:[row(1,3),row(2,3)]},
    {full:false,songs:[row(1,4),row(2,4)]},
    {full:false,songs:[row(2,5)]},
  ],(e,days,facts)=>{
    assert.equal(e.snapshots[2].excludedReason,null);
    const freshRecovery = source !== 'repair-job';
    assert.equal(e.snapshots[2].chartExclusions['1:4'],freshRecovery ? undefined : 'discontinuity-baseline');
    assert.equal(facts.some(f=>f.songId===1&&f.temporal.attributedDay==='2026-01-03'),freshRecovery);
    assert.equal(facts.some(f=>f.songId===1&&f.temporal.attributedDay==='2026-01-02'),false);
    assert.ok(facts.some(f=>f.songId===2&&f.type==='score-pb'&&f.temporal.attributedDay==='2026-01-03'));
    const resumed=facts.find(f=>f.songId===1&&f.type==='score-pb'&&f.temporal.attributedDay==='2026-01-04');
    assert.equal(resumed.before,900300);assert.equal(resumed.after,900400);
    assert.ok(facts.some(f=>f.songId===2&&f.type==='score-pb'&&f.temporal.attributedDay==='2026-01-05'));
  });
});
test('manual removal and full absence do not resurrect attendance',async()=>{
  await replay([
    {songs:[row(1,1),row(2,1)]},
    {songs:[row(2,1)],meta:{writer_source:'manual-score'}},
    {songs:[row(1,3),row(2,3)]},
    {full:false,songs:[],removed:[[2,4]],meta:{writer_source:'manual-score-delete'}},
    {full:false,songs:[row(2,5)]},
  ],(e,days,facts)=>{
    assert.equal(facts.some(f=>f.songId===1&&f.temporal.attributedDay==='2026-01-03'),false);
    assert.equal(facts.some(f=>f.songId===2&&f.temporal.attributedDay==='2026-01-05'),false);
  });
});
test('new manual chart has no attendance until a trusted baseline and later change',async()=>{
  await replay([
    {songs:[row(1,1)]},
    {songs:[row(1,1),row(2,2)],meta:{writer_source:'manual-score'}},
    {full:false,songs:[row(2,3)]},
    {full:false,songs:[row(2,4)]},
  ],(e,days,facts)=>{
    assert.equal(e.observations[1].evidenceLevel,'L0');
    assert.equal(facts.some(f=>f.songId===2&&['2026-01-02','2026-01-03'].includes(f.temporal.attributedDay)),false);
    assert.ok(facts.some(f=>f.songId===2&&f.type==='score-pb'&&f.temporal.attributedDay==='2026-01-04'));
  });
});
test('unchanged manual copy cannot prove progress; a later authoritative PB can',async()=>{
  await replay([
    {songs:[row(1,1),row(2,1)]},
    {full:false,songs:[row(1,2)],meta:{writer_source:'unknown'}},
    {songs:[row(1,2),row(2,1)],meta:{writer_source:'manual-score'}},
    {full:false,songs:[row(1,4)]},
    {full:false,songs:[row(1,5),row(2,5)]},
    {full:false,songs:[row(1,6)]},
  ],(e,days,facts)=>{
    assert.equal(e.snapshots[2].chartExclusions['1:4'],undefined);
    assert.equal(e.snapshots[3].chartExclusions['1:4'],undefined);
    assert.equal(facts.some(f=>f.songId===1&&f.temporal.attributedDay==='2026-01-03'),false);
    assert.equal(facts.some(f=>f.songId===1&&f.temporal.attributedDay==='2026-01-04'),true);
    assert.ok(facts.some(f=>f.songId===1&&f.type==='score-pb'&&f.temporal.attributedDay==='2026-01-05'));
  });
});

test('imported history followed only by authoritative deltas restores real milestones',async()=>{
  await replay([
    {songs:[row(1,1)],meta:{imported_via:'kinoko-history'}},
    {full:false,songs:[row(1,2,{high_score:920000})]},
    {full:false,songs:[row(1,3,{high_score:940000})]},
  ],async(e,days,facts)=>{
    assert.equal(e.snapshots[0].excludedReason,'import');
    assert.equal(e.snapshots[1].chartExclusions['1:4'],undefined);
    assert.equal(e.snapshots[1].freshChartBaselines['1:4'].song.high_score,900100);
    assert.equal(facts.some(f=>f.temporal.attributedDay==='2026-01-01'),false);
    assert.equal(facts.some(f=>f.temporal.attributedDay==='2026-01-02'),true);
    const resumed=facts.find(f=>f.type==='score-pb'&&f.temporal.attributedDay==='2026-01-03');
    assert.equal(resumed.before,920000);assert.equal(resumed.after,940000);
    const {curateSkillPassportMilestones}=await importGrowthModule('server/services/growth-passport/milestones.ts');
    assert.equal(facts.filter(f=>f.type==='score-pb').length,2);
    assert.equal(curateSkillPassportMilestones(facts,{from:'2026-01-01',to:'2026-01-06'}).milestones.length,1);
  });
});

for (const variant of ['unchanged-pb-time','pb-before-import','counter-regression','future-play']) test(`import recovery rejects ${variant}`,async()=>{
  const imported=row(1,1,{high_score:920000});
  const changes=variant==='unchanged-pb-time'?{highscore_datetime:imported.highscore_datetime}
    : variant==='pb-before-import'?{highscore_datetime:'2026-01-02 12:00:00'}
    : variant==='counter-regression'?{stage_cnt:0}
    : {update_datetime:'2026-01-04 12:00:00'};
  await replay([
    {songs:[row(1,1)]},
    {songs:[imported],meta:{imported_via:'kinoko-history'}},
    {full:false,songs:[row(1,3,{high_score:940000,...changes})]},
  ],(e,_days,facts)=>{
    assert.equal(e.snapshots[2].chartExclusions['1:4'],'discontinuity-baseline');
    assert.equal(e.snapshots[2].freshChartBaselines['1:4'],undefined);
    assert.equal(facts.some(f=>f.temporal.attributedDay==='2026-01-03'),false);
  });
});

for(const source of ['unknown','sakura-bot-sync']) test(`empty ${source} batch preserves authoritative comparison`,async()=>{
  await replay([
    {songs:[row(1,1)]},
    {full:false,songs:[],meta:{writer_source:source}},
    {full:false,songs:[row(1,3)]},
  ],(e,days,facts)=>{
    assert.equal(e.snapshots[1].identity,e.snapshots[0].identity);
    assert.equal(e.snapshots[1].excludedReason,source==='unknown'?'unknown-source':'dispatcher-transfer');
    const resumed=facts.find(f=>f.type==='score-pb'&&f.temporal.attributedDay==='2026-01-03');
    assert.equal(resumed.before,900100);assert.equal(resumed.after,900300);
  });
});

test('legacy compact sync observation times retain UTC+8 and millisecond precision',async()=>{
  await replay([
    {songs:[row(1,1)],meta:{ts:'20260101_130000'}},
    {full:false,songs:[row(1,2)],meta:{ts:'20260102_130000_123456'}},
    {full:false,songs:[row(1,3)],meta:{ts:'not-a-time'}},
  ],(e,days,facts)=>{
    assert.equal(e.observations.find(x=>x.orderKey.includes('data_20260101_')).observedAt,'2026-01-01T05:00:00.000Z');
    assert.equal(e.observations.find(x=>x.orderKey.includes('data_20260102_')).observedAt,'2026-01-02T05:00:00.123Z');
    assert.equal(e.snapshots[1].excludedReason,null);
    assert.ok(facts.some(f=>f.type==='score-pb'&&f.temporal.attributedDay==='2026-01-02'));
    assert.equal(e.snapshots[2].excludedReason,'unknown-source');
    assert.equal(facts.some(f=>f.temporal.attributedDay==='2026-01-03'),false);
  });
});

test('an authoritative source switch through deltas still requires a full baseline',async()=>{
  await replay([
    {songs:[row(1,1)]},
    {full:false,songs:[row(1,2)],meta:{writer_source:'hiroba'}},
    {full:false,songs:[row(1,3)],meta:{writer_source:'hiroba'}},
    {songs:[row(1,4)],meta:{writer_source:'hiroba'}},
    {full:false,songs:[row(1,5)],meta:{writer_source:'hiroba'}},
  ],(e,days,facts)=>{
    assert.equal(e.snapshots[1].excludedReason,'source-switch');
    assert.equal(e.snapshots[2].excludedReason,'discontinuity-baseline');
    assert.equal(e.snapshots[3].excludedReason,'discontinuity-baseline');
    assert.equal(facts.some(f=>['2026-01-02','2026-01-03','2026-01-04'].includes(f.temporal.attributedDay)),false);
    assert.ok(facts.some(f=>f.type==='score-pb'&&f.temporal.attributedDay==='2026-01-05'));
  });
});

test('a sync of only new charts contributes event days for Recent and crowns for Weekly', async () => {
  const score = { ...row(12, 3), stage_cnt: 2, clear_cnt: 2, full_combo_cnt: 1, dondaful_combo_cnt: 0,
    best_score_rank: 7, good_cnt: 99, ok_cnt: 1, ng_cnt: 0, combo_cnt: 100 };
  await replay([
    { songs: [] },
    { full: false, songs: [], meta: { ts: '2026-01-03 09:15:00' } },
    { full: false, songs: [score] }
  ], (evidence, days, facts) => {
    const latest = evidence.observations.at(-1);
    assert.deepEqual(latest.eventDays, ['2026-01-03']);
    assert.equal(days[2].uniqueCharts, 1);
    assert.deepEqual(facts.filter(f => f.evidence.sourceRevision === latest.revision).map(f => f.type).sort(), ['fc', 'rank-upgrade']);
  });
});
