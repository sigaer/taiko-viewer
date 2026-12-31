import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHirobaBrowserExport, assertHirobaImportTarget } from '../utils/hirobaBrowserExport.ts';
import { browserScore, mergeBrowserScore } from '../server/internal/account/hiroba-browser-import.ts';
import { accountPublicationFixture as fixture } from './fixtures/accountScorePublicationHarness.mjs';

const id = '123456789012';
const exportedAt = '2026-10-11T01:00:00.000Z';
const envelope = (songs: any[] = []) => ({ format: 'sakura-hiroba-scores', version: 1, taikoNo: id,
  exportedAt, complete: true, scope: { genres: [1,2,3,4,5,6,7,8], levels: [4,5] }, expectedCharts: songs.length, songs });
const row = (song_no=1, high_score=900000) => ({ song_no, level: 4, high_score, stage_cnt: 3,
  good_cnt: 800, ok_cnt: 2, ng_cnt: 1, pound_cnt: 10, combo_cnt: 799, best_score_rank: 6, _hiroba_crown: 'gold' });
const options = { identity: id, source: 'hiroba' };

test('envelope rejects partial, version, malformed time and scope before writing', () => {
  for (const change of [{complete:false},{expectedCharts:1},{version:2},{taikoNo:123},
    {exportedAt:'invalid'}, {scope:{genres:[1],levels:[4]}}, {scope:{genres:[1,2,3,4,5,6,7,8],levels:[4,4]}}])
    assert.throws(() => parseHirobaBrowserExport({...envelope(),...change}));
  assert.throws(() => assertHirobaImportTarget(envelope() as any,'999999999999','hiroba'),/不一致/);
  assert.throws(() => assertHirobaImportTarget(envelope() as any,id,'manual'),/切换/);
});

test('lower imported best cannot replace higher score judgments, date or options', () => {
  const old = {...row(), high_score:1000000, highscore_datetime:'2026-01-01 10:00:00', good_cnt:900, option_flg:[1]};
  const merged = mergeBrowserScore(old, browserScore({...row(),stage_cnt:8,best_score_rank:8}), '2026-10-11 09:00:00');
  assert.equal(merged.high_score,1000000); assert.equal(merged.good_cnt,900);
  assert.equal(merged.highscore_datetime,old.highscore_datetime); assert.deepEqual(merged.option_flg,[1]);
  assert.equal(merged.stage_cnt,8); assert.equal(merged.best_score_rank,8);
});

test('new best drops unrelated judgment/option fields and keeps cumulative achievements', () => {
  const merged = mergeBrowserScore({...row(), high_score:800000, stage_cnt:9, good_cnt:600,
    option_flg:[1], tone_flg:[2], _hiroba_crown:'dondaful', dondaful_combo_cnt:2},
    browserScore({high_score:900000,_hiroba_crown:'silver'}),'2026-10-11 09:00:00');
  assert.equal(merged.good_cnt,undefined); assert.equal(merged.option_flg,undefined);
  assert.equal(merged.stage_cnt,9); assert.equal(merged._hiroba_crown,'dondaful');
  assert.equal(merged.dondaful_combo_cnt,2);
});

test('actual publication merges imports without creating locks or manual override, replay is idempotent', async () => fixture(async (service:any,state:any) => {
  const result = await service.importAccountSongs(1,envelope([row(1),row(3)]),'','1');
  assert.equal(result.updated,1); assert.equal(result.created,1); assert.equal(state.locks.size,0); assert.equal(state.inserts,0);
  const data=await service.readUserdata(id);
  assert.equal(data.songs.length,3); assert.equal(data.songs.find((r:any)=>r.song_no===2).high_score,700000);
  assert.equal(data.songs.some((r:any)=>r._manual_override),false);
  const again=await service.importAccountSongs(1,envelope([row(1),row(3)]),'','1');
  assert.equal(again.updated,0); assert.equal(again.unchanged,2);
},options));

test('existing explicit and manual locks are preserved and their scores are skipped', async () => fixture(async(service:any,state:any)=>{
  state.locks.add('1:4');
  const data=await service.readUserdata(id); data.songs[1]._manual_override=true;
  await service.writeUserdataWithHistory(id,data,'web-account');
  const result=await service.importAccountSongs(1,envelope([row(1),row(2)]));
  assert.equal(result.locked,2); assert.equal(result.updated,0); assert.deepEqual([...state.locks],['1:4']);
  assert.equal((await service.readUserdata(id)).songs[0].high_score,800000);
},options));

test('wrong Taiko number, binding switch and corrupt batch do not publish changes', async()=>fixture(async(service:any,state:any)=>{
  await assert.rejects(service.importAccountSongs(1,{...envelope([row()]),taikoNo:'999999999999'}),/不一致/);
  await assert.rejects(service.importAccountSongs(1,envelope([row()]),'','2'),/绑定已变更/);
  await assert.rejects(service.importAccountSongs(1,envelope([row(1),{...row(2),combo_cnt:9001}])),/最大连击/);
  assert.equal((await service.readUserdata(id)).songs[0].high_score,800000);
  assert.equal(state.locks.size,0);
},options));

test('zero records preserve current scores, unknown songs are counted and not synthesized', async()=>fixture(async(service:any)=>{
  assert.equal((await service.importAccountSongs(1,envelope())).updated,0);
  const result=await service.importAccountSongs(1,envelope([row(999999)]));
  assert.equal(result.skipped,1); assert.equal((await service.readUserdata(id)).songs.length,2);
},options));

test('profile-only imports retain scores, reject stale art, and never import ownership fields', async () => fixture(async (service:any) => {
  const sharp = (await import('sharp')).default;
  const art = (await sharp({create:{width:290,height:48,channels:4,background:'#405060'}}).png().toBuffer()).toString('base64');
  const first = {...envelope(), nickname:'玩家', title:'称号', art:{plate:art,dan:art}, profile:{userid:'wrong'}, verifiedTitle:'wrong'};
  const original = await service.readUserdata(id);
  await service.importAccountSongs(1,first);
  const result = await service.readUserdata(id);
  assert.deepEqual(result.songs,original.songs);
  assert.deepEqual(result.achievement,original.achievement);
  assert.equal(result.profile.userid,id);
  assert.equal(result.profile.verifiedTitle,undefined);
  assert.equal(result.profile.gameCostume.mydon_name,'玩家');
  assert.equal(result.profile.gameCostume.title,'称号');
  assert.ok(result.profile.gameCostume.hirobaDan && result.profile.gameCostume.hirobaPlate);
  await service.importAccountSongs(1,{...first,exportedAt:'2026-10-10T20:10:00Z',title:'旧称号'});
  assert.deepEqual((await service.readUserdata(id)).profile,result.profile);
  await service.importAccountSongs(1,{...envelope(),exportedAt:'2026-10-11T01:00:01Z',title:'新称号',art:{plate:'invalid',dan:null}});
  const current=(await service.readUserdata(id)).profile.gameCostume;
  assert.equal(current.title,'新称号');
  assert.equal(current.mydon_name,'玩家');
  assert.equal(current.hirobaPlate,undefined);
  assert.equal(current.hirobaDan,undefined);
},options));
