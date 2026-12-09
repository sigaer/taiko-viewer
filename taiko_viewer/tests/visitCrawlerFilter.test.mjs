import test from 'node:test';
import assert from 'node:assert/strict';

const { isAutomationUserAgent } = await import('../server/utils/admin/automation-ua.ts');
const { isCountableUserAgent, visitNetworkKeySource } = await import('../server/services/user-activity/visit-rules.ts');
const { visitKey } = await import('../server/services/user-activity/visit-recorder.ts');
const { parseBeaconLine, createBeaconCollector, candidateIpKeys, chunk, userAgentFamily, isDayKey } =
  await import('../scripts/visit-suspect-reclassify.ts');

const CRAWLERS = {
  metaAgent: 'meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)',
  metaAgentBare: 'meta-externalagent/1.1',
  facebookHit: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  googleOther: 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.69 Mobile Safari/537.36 (compatible; GoogleOther)',
  chatgptUser: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
  headless: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
  contactUrl: 'Mozilla/5.0 (compatible; ExampleFetcher/2.0; +https://example.com/fetcher) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'
};

const BROWSERS = {
  chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  iosSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  androidChrome: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  androidWebView: 'Mozilla/5.0 (Linux; Android 13; Pixel 7 Build/TQ3A.230805.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36',
  wechatAndroid: 'Mozilla/5.0 (Linux; Android 12; V2134A Build/SP1A.210812.003; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/107.0.5304.141 Mobile Safari/537.36 XWEB/5023 MMWEBSDK/20230701 MMWEBID/1234 MicroMessenger/8.0.40.2420(0x28002837) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64',
  wechatIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.43(0x18002b2c) NetType/WIFI Language/zh_CN',
  qqBrowser: 'Mozilla/5.0 (Linux; U; Android 12; zh-cn; PDEM10 Build/SKQ1.210216.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/109.0.5414.86 MQQBrowser/14.1 Mobile Safari/537.36 COVC/046517',
  ucBrowser: 'Mozilla/5.0 (Linux; U; Android 12; zh-CN; V2049A Build/SP1A.210812.003) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/100.0.4896.58 UCBrowser/16.0.8.1281 Mobile Safari/537.36',
  sogouMobile: 'Mozilla/5.0 (Linux; Android 10; HMA-AL00 Build/HUAWEIHMA-AL00; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/68.0.3440.91 Mobile Safari/537.36 SogouMSE,SogouMobileBrowser/5.38.3',
  quark: 'Mozilla/5.0 (Linux; U; Android 13; zh-CN; 22081212C Build/TKQ1.220829.002) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/100.0.4896.58 Quark/6.9.0.441 Mobile Safari/537.36',
  huawei: 'Mozilla/5.0 (Linux; Android 10; HarmonyOS; ELS-AN00; HMSCore 6.12.0.302) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.88 HuaweiBrowser/14.0.2.311 Mobile Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
  miui: 'Mozilla/5.0 (Linux; U; Android 13; zh-cn; 2211133C Build/TKQ1.220905.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/109.0.5414.118 Mobile Safari/537.36 XiaoMi/MiuiBrowser/18.0.30519',
  yandex: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 YaBrowser/24.12.0.0 Safari/537.36'
};

test('crawler user agents are automation and never counted by the beacon', () => {
  for (const [name, ua] of Object.entries(CRAWLERS)) {
    assert.equal(isAutomationUserAgent(ua), true, name);
    assert.equal(isCountableUserAgent(ua), false, name);
  }
});

test('every listed crawler token is matched inside a browser-shaped UA', () => {
  const tokens = ['meta-externalagent', 'meta-externalfetcher', 'meta-webindexer', 'facebookexternalhit', 'facebookcatalog',
    'GoogleOther', 'Google-InspectionTool', 'Storebot-Google', 'FeedFetcher-Google', 'Mediapartners-Google', 'APIs-Google',
    'ChatGPT-User', 'OAI-SearchBot', 'Perplexity-User', 'Claude-User', 'Claude-SearchBot', 'anthropic-ai', 'cohere-ai',
    'Diffbot', 'ia_archiver', 'Scrapy', 'HTTrack', 'Nutch', 'AhrefsSiteAudit', 'MJ12', 'DataForSeo', 'Barkrowler'];
  for (const token of tokens) {
    const ua = `${BROWSERS.chrome} ${token}/1.0`;
    assert.equal(isAutomationUserAgent(ua), true, token);
    assert.equal(isCountableUserAgent(ua), false, token);
  }
});

test('real browsers and in-app browsers stay countable and are not automation', () => {
  for (const [name, ua] of Object.entries(BROWSERS)) {
    assert.equal(isAutomationUserAgent(ua), false, name);
    assert.equal(isCountableUserAgent(ua), true, name);
  }
});

test('browser shape is a beacon-only rule', () => {
  for (const ua of ['SomeTool/1.0', 'Mozilla/5.0', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Opera/9.80 (Windows NT 6.1) Presto/2.12']) {
    assert.equal(isCountableUserAgent(ua), false, ua);
    assert.equal(isAutomationUserAgent(ua), false, `${ua} stays out of the shared log rule`);
  }
});

test('network key groups IPv6 by /64 and passes IPv4 through', () => {
  assert.equal(visitNetworkKeySource('203.0.113.5'), '203.0.113.5');
  assert.equal(visitNetworkKeySource('::ffff:203.0.113.5'), '203.0.113.5');
  assert.equal(visitNetworkKeySource('::FFFF:203.0.113.5'), '203.0.113.5');
  assert.equal(visitNetworkKeySource('::ffff:cb00:7105'), '203.0.113.5');
  assert.equal(visitNetworkKeySource('2a03:2880:f800:1::1'), '2a03:2880:f800:0001::/64');
  assert.equal(visitNetworkKeySource('2A03:2880:F800:0001:FACE:B00C:0:25DE'), '2a03:2880:f800:0001::/64');
  assert.equal(visitNetworkKeySource('2001:db8::1'), '2001:0db8:0000:0000::/64');
  assert.equal(visitNetworkKeySource('2001:db8:0:0:1::1'), '2001:0db8:0000:0000::/64');
  assert.equal(visitNetworkKeySource('::1'), '0000:0000:0000:0000::/64');
  assert.equal(visitNetworkKeySource('fe80::1%eth0'), 'fe80:0000:0000:0000::/64');
  assert.equal(visitNetworkKeySource('64:ff9b::203.0.113.5'), '0064:ff9b:0000:0000::/64');
  assert.notEqual(visitNetworkKeySource('2a03:2880:f800:1::1'), visitNetworkKeySource('2a03:2880:f800:2::1'));
  for (const bad of ['unknown', '', 'garbage', '1.2.3', '2001:db8:::1', '203.0.113.5, 10.0.0.1'])
    assert.equal(visitNetworkKeySource(bad), bad, bad);
  assert.equal(visitNetworkKeySource(undefined), '');
});

const line = (ip, time, request, status, ua) =>
  `${ip} - - [${time}] "${request} HTTP/1.1" ${status} 0 "https://viewer.sakura-bot.cn/" "${ua}"`;

test('only successful beacons are parsed, bucketed by Beijing day', () => {
  const crawler = parseBeaconLine(line('57.141.0.1', '07/Dec/2026:18:05:00 +0800', 'POST /api/metrics/visit', 204, CRAWLERS.metaAgent));
  assert.deepEqual(crawler, { day: '2026-12-07', ip: '57.141.0.1', ua: CRAWLERS.metaAgent, countable: false });
  assert.equal(parseBeaconLine(line('198.51.100.7', '07/Dec/2026:18:05:00 +0800', 'POST /api/metrics/visit', 204, BROWSERS.chrome)).countable, true);
  assert.equal(parseBeaconLine(line('57.141.0.1', '07/Dec/2026:18:05:00 +0800', 'POST /api/metrics/visit', 503, CRAWLERS.metaAgent)), null);
  assert.equal(parseBeaconLine(line('57.141.0.1', '07/Dec/2026:18:05:00 +0800', 'GET /songs/403', 200, CRAWLERS.metaAgent)), null);
  assert.equal(parseBeaconLine('not a log line'), null);
  assert.equal(parseBeaconLine(line('57.141.0.1', '07/Dec/2026:15:59:59 +0000', 'POST /api/metrics/visit', 204, CRAWLERS.metaAgent)).day, '2026-12-07');
  assert.equal(parseBeaconLine(line('57.141.0.1', '07/Dec/2026:16:00:00 +0000', 'POST /api/metrics/visit', 204, CRAWLERS.metaAgent)).day, '2026-12-08');
  assert.equal(parseBeaconLine(line('57.141.0.1', '07/Dec/2026:23:59:59 +0800', 'POST /api/metrics/visit?x=1', 204, CRAWLERS.metaAgent)).day, '2026-12-07');
});

test('collector selects only crawler beacons in range and skips addresses shared with browsers', () => {
  const salt = 'unit-salt';
  const collector = createBeaconCollector({ from: '2026-12-07', to: '2026-12-07' });
  for (const entry of [
    line('57.141.0.1', '07/Dec/2026:18:05:00 +0800', 'POST /api/metrics/visit', 204, CRAWLERS.metaAgent),
    line('57.141.0.1', '07/Dec/2026:18:06:00 +0800', 'POST /api/metrics/visit', 204, CRAWLERS.metaAgentBare),
    line('2a03:2880:f800:1::1', '07/Dec/2026:20:45:00 +0800', 'POST /api/metrics/visit', 204, CRAWLERS.metaAgent),
    line('198.51.100.7', '07/Dec/2026:18:05:00 +0800', 'POST /api/metrics/visit', 204, BROWSERS.chrome),
    line('198.51.100.9', '07/Dec/2026:18:05:00 +0800', 'POST /api/metrics/visit', 204, CRAWLERS.metaAgent),
    line('198.51.100.9', '07/Dec/2026:19:00:00 +0800', 'POST /api/metrics/visit', 204, BROWSERS.iosSafari),
    line('57.141.0.2', '07/Dec/2026:18:05:00 +0800', 'POST /api/metrics/visit', 429, CRAWLERS.metaAgent),
    line('57.141.0.3', '07/Dec/2026:18:05:00 +0800', 'GET /', 200, CRAWLERS.metaAgent),
    line('57.141.0.4', '08/Dec/2026:00:00:00 +0800', 'POST /api/metrics/visit', 204, CRAWLERS.metaAgent)
  ]) collector.add(entry);
  assert.equal(collector.lines, 9);
  assert.equal(collector.beacons, 6);
  assert.deepEqual([...collector.days.keys()], ['2026-12-07']);
  const day = collector.days.get('2026-12-07');
  assert.equal(day.crawlerBeacons, 4);
  assert.deepEqual([...day.crawlerIps].sort(), ['198.51.100.9', '2a03:2880:f800:1::1', '57.141.0.1']);
  assert.deepEqual(collector.topFamilies(), [['meta-externalagent', 4]]);

  const { keys, crawlerAddresses, sharedAddresses } = candidateIpKeys(salt, day);
  assert.equal(crawlerAddresses, 2);
  assert.equal(sharedAddresses, 1);
  assert.deepEqual(new Set(keys), new Set([
    visitKey(salt, 'ip', '57.141.0.1'),
    visitKey(salt, 'ip', '2a03:2880:f800:1::1'),
    visitKey(salt, 'ip', '2a03:2880:f800:0001::/64')
  ]));
  assert.equal(keys.includes(visitKey(salt, 'ip', '198.51.100.9')), false);
});

test('a browser beacon in the same /64 protects the network key', () => {
  const salt = 'unit-salt';
  const { keys, sharedAddresses } = candidateIpKeys(salt, {
    crawlerIps: new Set(['2001:db8:1:2::a']),
    browserIps: new Set(['2001:db8:1:2::b']),
    browserNetworks: new Set([visitNetworkKeySource('2001:db8:1:2::b')])
  });
  assert.deepEqual(keys, []);
  assert.equal(sharedAddresses, 1);
});

test('batching, UA family and day key helpers', () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 2), []);
  assert.equal(chunk(Array.from({ length: 1001 }, (_, i) => i)).length, 3);
  assert.throws(() => chunk([1], 0));
  assert.equal(userAgentFamily(CRAWLERS.metaAgentBare), 'meta-externalagent');
  assert.equal(userAgentFamily(CRAWLERS.headless), 'headless');
  assert.equal(userAgentFamily('SomeTool/1.0'), 'sometool');
  assert.equal(userAgentFamily('-'), '(empty)');
  assert.equal(isDayKey('2026-12-07'), true);
  for (const bad of ['2026-12-7', '2026-13-01', '', null]) assert.equal(isDayKey(bad), false, String(bad));
});
