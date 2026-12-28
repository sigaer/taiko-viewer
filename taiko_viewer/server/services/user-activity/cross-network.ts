import { isIPv4 } from 'node:net';
import { exclusionReason, trafficHash, type AccessRequest } from '../../utils/admin/traffic-rules.ts';
import { visitKey } from './visit-recorder.ts';

const WINDOW_MS = 15_000;
const MAX_PAGES = 2048;
const chrome = /^Mozilla\/5\.0 \(Windows NT 10\.0; Win64; x64\) AppleWebKit\/537\.36 \(KHTML, like Gecko\) Chrome\/\d+\.0\.0\.0 Safari\/537\.36$/;
const origin = 'https://viewer.sakura-bot.cn/';

export type CrossNetworkHit = { time: number; network: string };
type Page = { time: number; key: string; subnet: string; direct: boolean };
export type PageWindow = { pages: Page[]; overflowUntil: number };

// Persist only keyed digests across log batches. The full URL (including its
// query) and exact UA must match. Ambiguous page loads never identify a visit.
export function crossNetworkDetector(salt: string, routes: RegExp[], saved?: PageWindow) {
  let pages = saved?.pages ?? [];
  let overflowUntil = saved?.overflowUntil ?? 0;
  const hits: CrossNetworkHit[] = [];
  function add(r: AccessRequest) {
    if (!chrome.test(r.ua)) return;
    const beacon = r.method === 'POST' && r.target === '/api/metrics/visit' && r.status === 204;
    if (beacon) {
      if (r.protocol !== 'HTTP/1.1' || !r.referer.startsWith(origin) || !isIPv4(r.ip)) return;
    } else if (exclusionReason(r, routes)) return;

    const target = beacon ? r.referer.slice(origin.length - 1) : r.target;
    const key = trafficHash(salt, r.ua + '\n' + target);
    const subnet = trafficHash(salt, 'v4/24:' + r.ip.slice(0, r.ip.lastIndexOf('.')));
    pages = pages.filter(p => p.time >= r.time - WINDOW_MS);
    if (!beacon) {
      if (pages.length >= MAX_PAGES) {
        pages = [];
        overflowUntil = r.time + WINDOW_MS;
      }
      pages.push({key, subnet, time: r.time,
        direct: r.referer === '-' && r.protocol === 'HTTP/1.1' && isIPv4(r.ip)});
      return;
    }
    if (r.time <= overflowUntil) return;
    const matching = pages.filter(p => p.key === key && p.time <= r.time);
    if (matching.length === 1 && matching[0].direct && matching[0].subnet !== subnet) {
      hits.push({time: r.time, network: visitKey(salt, 'ip', r.ip)});
    }
  }
  return {add, hits, checkpoint: (): PageWindow => ({pages, overflowUntil})};
}
