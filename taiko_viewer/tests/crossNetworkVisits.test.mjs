import test from 'node:test';
import assert from 'node:assert/strict';
import { crossNetworkDetector } from '../server/services/user-activity/cross-network.ts';
import { visitKey } from '../server/services/user-activity/visit-recorder.ts';
import { parseAccessLine } from '../server/utils/admin/traffic-rules.ts';
import { activitySummary } from '../server/infrastructure/da2/activity.ts';

const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';
const page = parseAccessLine(`192.0.2.1 - - [27/Dec/2026:23:59:56 +0800] "GET /songs/123?x=private HTTP/1.1" 200 100 "-" "${ua}"`);
const post = parseAccessLine(`203.0.113.3 - - [28/Dec/2026:00:00:02 +0800] "POST /api/metrics/visit HTTP/1.1" 204 0 "https://viewer.sakura-bot.cn/songs/123?x=private" "${ua}"`);
const detect = (saved) => crossNetworkDetector('salt', [/^\/songs\/\d+$/], saved);

test('full URL and exact browser survive separate batches and midnight without raw metadata', () => {
  const first = detect();
  first.add(page);
  const saved = JSON.stringify(first.checkpoint());
  for (const text of ['192.0', 'private', 'Chrome', 'songs']) assert.ok(!saved.includes(text));
  const next = detect(JSON.parse(saved));
  next.add(post);
  assert.deepEqual(next.hits, [{time: post.time, network: visitKey('salt', 'ip', post.ip)}]);
});

test('no exclusion on a single signal, ambiguous request, same subnet or stale evidence', () => {
  for (const change of [
    {ip:page.ip}, {ip:'192.0.2.24'}, {ip:'2001:db8::1'}, {protocol:'HTTP/2.0'}, {status:503},
    {ua:ua.replace('154','153')}, {time:page.time - 1000}, {time:page.time + 16000},
    {referer:'-'}, {referer:post.referer + 'x'}, {referer:post.referer.replace('.cn/', '.cn.invalid/')}
  ]) {
    const d = detect();
    d.add(page);
    d.add({...post, ...change});
    assert.equal(d.hits.length, 0);
  }
  for (const loads of [[], [page, page], [page, {...page, ip:post.ip}], [{...page,status:404}],
    [{...page,referer:'https://example.org/'}], [{...page,protocol:'HTTP/2.0'}], [{...page,path:'/api/user'}]]) {
    const d = detect();
    loads.forEach(d.add);
    d.add(post);
    assert.equal(d.hits.length, 0);
  }
});

test('cross-network classification removes a device from all activity windows', () => {
  const day = '2026-12-28';
  const stats = activitySummary(day, day, [], [
    {day,device:'a',account:null,suspect:2}, {day,device:'b',account:null,suspect:0}
  ]);
  assert.deepEqual([stats.dauToday,stats.dauAnonymous,stats.wau7d,stats.mau30d,stats.suspectDevicesToday],[1,1,1,1,1]);
});
