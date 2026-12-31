import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { SongCatalogItem } from '../types/content.ts';
import { accountRegion, arcadeRegion, regionalStatus, regionalShelf, regionalLevel, regionalSong } from '../utils/arcadeRegion.ts';
import { catalogState, catalogQuery, regionSwitch, sortSwitch, songSearchRequest, catalogRequest, searchAllState, songDetailLocation } from '../utils/rework/catalog.ts';
import { goalChartAvailable } from '../utils/playerGoal.ts';
import { hirobaCard, temporaryDonderName } from '../server/internal/account/hiroba-binding.ts';
import { verificationMail } from '../server/internal/account/verification-mail.ts';
import { publicFailure } from '../server/internal/i18n/failure.ts';
import { hirobaMessage } from '../utils/hirobaMessages.ts';

test('search, view all results and detail retain the selected market and historical songs', () => {
  for (const region of ['cn', 'jp', 'asia', 'kr'] as const) {
    const panel = songSearchRequest(' 桜 ', region);
    const query = catalogQuery(searchAllState(' 桜 ', region));
    assert.deepEqual(query, { q: '桜', region, shelf: 'all' });
    assert.deepEqual(catalogRequest(query, 8), panel);
    assert.equal(panel.region, region);
    assert.equal('shelfStatus' in panel, false);
    assert.deepEqual(songDetailLocation(5, 'all', region).query, { region });
  }
});

const match = { accepted: true, isDeleted: 0, isAsiaBanned: 0, isKrBanned: 0 };
const evidence = { source:'https://taiko.wiki/api/song', snapshot_sha256:'a'.repeat(64),
  status: 'available_candidate', freshness: 'cache', levels:{ 4:8 }, matches:[match] } satisfies NonNullable<SongCatalogItem['arcade_availability']>['overseas'];
function row(changes: Record<string,unknown> = {}) {
  return { id:37, song_name:'Test', type:'游戏音乐', shelf_status:1, level_4:9, level_5:10,
    arcade_availability:{overseas:{...evidence,...changes}} } as SongCatalogItem;
}

test('market selection does not switch the authenticated provider', () => {
  assert.equal(arcadeRegion(['kr']), 'cn');
  assert.equal(arcadeRegion('cn'), 'cn');
  assert.equal(accountRegion('hiroba','cn'),'jp');
  assert.equal(accountRegion('hiroba','kr'),'kr');
  assert.equal(accountRegion('wahlap','jp'),'cn');
  assert.equal(accountRegion('manual','asia'),'asia');
  assert.equal(accountRegion('unknown','jp'),'cn');
});

test('independent rosters, per-course ratings and goals never mutate other regions', () => {
  const song = Object.freeze(row());
  const japan = regionalSong(song,'jp');
  const mainland = regionalSong({ ...song, shelf_status:0, arcade_availability:{
    ...song.arcade_availability, cn: {status:'available',levels:{4:6}}
  }},'cn');
  assert.equal(mainland.level_4,6);
  assert.equal(mainland.level_5,'-');
  assert.equal(regionalSong(mainland,'jp').level_4,8);
  assert.equal(regionalStatus(song,'cn'),'unavailable');
  assert.equal(regionalStatus(song,'jp'),'candidate');
  assert.equal(japan.level_4,8);
  assert.equal(japan.level_5,'-');
  assert.equal(regionalShelf(song,'jp'),0);
  assert.equal(song.shelf_status,1);
  assert.equal(song.level_5,10);
  assert.equal(goalChartAvailable(song,4,'wahlap'),false);
  assert.equal(goalChartAvailable(song,4,'hiroba'),true);
  assert.equal(goalChartAvailable(song,5,'hiroba'),false);
  const restricted = row({matches:[{...match,isKrBanned:1}]});
  assert.equal(regionalStatus(restricted,'asia'),'candidate');
  assert.equal(regionalStatus(restricted,'kr'),'restricted');
  assert.equal(goalChartAvailable(restricted,4,'hiroba','kr'),false);
  assert.equal(regionalStatus(row({matches:[{...match,isAsiaBanned:1}]}),'kr'),'restricted');
  assert.equal(regionalStatus(row({matches:[{...match,isAsiaBanned:null}]}),'asia'),'unknown');
  assert.equal(regionalStatus(row({matches:[{...match,isAsiaBanned:1},match]}),'kr'),'candidate');
});

test('missing, stale, removed, incomplete or conflicting proof never becomes playable', () => {
  for (const change of [{matches:[]},{matches:[{...match,accepted:false}]},{matches:[{...match,isDeleted:1}]},
    {snapshot_sha256:''},{source:'other'},{freshness:'unavailable'},{levels:{4:0,5:12}},{status:'unknown'}]) {
    assert.equal(regionalStatus(row(change),'jp'),'unknown');
    assert.equal(regionalShelf(row(change),'jp'),1);
  }
  assert.equal(regionalStatus({...row(),shelf_status:2},'jp'),'other');
  assert.equal(regionalStatus(row({status:'removed_candidate'}),'jp'),'unavailable');
  assert.equal(regionalLevel(row({levels:{4:7,5:'0'}}),5,'jp'),'-');
});

test('Donder numbers retain all digits and cannot be supplied as numbers, missing digits or pasted login data', () => {
  assert.equal(hirobaCard(' ００１２ ３４５６-７８９０ '),'001234567890');
  for (const bad of [null,'','0','12345678901',123456789012,'1234567890123','test@example.test','123456x89012','000000000000'])
    assert.throws(()=>hirobaCard(bad), (err: any)=>err.statusMessage==='hiroba-invalid-card');
  for(let n=0;n<20;n++) assert.match(temporaryDonderName(),/^[ぁ-ゖ]{5}$/u);
});

test('mail and API failures follow the request language without changing protocol statuses', () => {
  for (const purpose of ['register','qq_bind','reset'] as const) {
    for(const locale of ['ja','zh']){
      const mail = verificationMail('123456',purpose,locale);
      assert.match(mail.html,new RegExp('lang="'+locale+'"'));
      for(const text of [mail.text,mail.html]) {
        assert.ok(text.includes('123456'));
        assert.match(text,locale==='ja'?/10 分間有効/:/10 分钟内有效/);
      }
    }
  }
  assert.throws(()=>verificationMail('<i>','reset','ja'));
  const messages = (language:string)=>JSON.parse(readFileSync(new URL('../locales/'+language+'.json',import.meta.url),'utf8'));
  for (const lang of ['zh','ja']) {
    const errors=messages(lang).arcade.error;
    const t=(key:string)=>errors[key.split('.').at(-1)!] ?? key;
    for (const key of Object.keys(messages('zh').arcade.error)) {
      const value=publicFailure(key,409,lang,t);
      assert.equal(value,errors[key]);assert.notEqual(value,key);
    }
    assert.equal(publicFailure('profile-changed',409,lang,t),'profile-changed');
    assert.equal(publicFailure('请先登录',401,lang,t),lang==='ja'?'ログインしてください':'请先登录');
  }
  assert.match(publicFailure('同步冷却中，请在 45 秒后重试',429,'ja',x=>x),/45 秒/);
  assert.match(hirobaMessage('导出太鼓番 001234567890 与当前账号 123456789012 不一致','ja',''),/001234567890.*一致しません/);
});

test('sync result details translate without modifying stored receipts', async () => {
  const { syncMessage, syncLogForDisplay } = await import('../server/internal/i18n/sync.ts');
  const message = '部分成绩读取失败，原成绩已保留，请稍后重试。';
  const result = { targetId:'local', ok:false, statusCode:502, label:'Sakura bot', message,
    receivedBytes:0, decompressedBytes:0, songCount:null };
  const receipt = { id:1, taikoId:'000001234567', status:'failed', targetIds:['local'],
    results:[result], originalBytes:0, compressedBytes:0, createdAt:'', updatedAt:'' };
  const jp = syncLogForDisplay(receipt, 'ja')!;
  assert.match(jp.results[0].message, /保持されて/);
  assert.equal(jp.results[0].statusCode, 502);
  assert.equal(jp.taikoId, receipt.taikoId);
  assert.equal(syncLogForDisplay(receipt, 'zh'), receipt);
  assert.equal(result.message, message);
  assert.match(syncMessage('已读取 12 条，新增 4 条，更新 3 条','ja',true), /12 件.*4 件.*3 件/);
  assert.match(syncMessage('Sakura bot 已刷新 userdata 与历史快照','ja',true), /履歴/);
});

test('overseas catalogues start in song order and only use mainland dates when explicitly chosen', () => {
  const mainland = catalogState({ q: '風', page: '3' });
  assert.equal(mainland.sort, 'open-day-desc');
  for (const region of ['jp', 'asia', 'kr'] as const) {
    const overseas = catalogState({ q: '風' }, region);
    assert.equal(overseas.sort, 'catalog');
    assert.deepEqual(overseas, regionSwitch(mainland, region));
    assert.deepEqual(catalogQuery(overseas), { q: '風', region });
    const sorted = sortSwitch(overseas, 'open-day-desc');
    assert.deepEqual(catalogState(catalogQuery(sorted)), sorted);
    assert.equal(regionSwitch(overseas, 'cn').sort, 'open-day-desc');
    assert.equal(catalogState({ region: 'cn' }, region).sort, 'open-day-desc');
  }
});
