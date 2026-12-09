// Pure request checks for POST /api/metrics/visit. No imports beyond node:net and
// the shared UA rule so they can be unit-tested without Nuxt or MySQL.
import { isIP } from "node:net";
import { isAutomationUserAgent } from "../../utils/admin/automation-ua.ts";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Max distinct devices one network address may register per day before new ones are marked suspect. */
export const VISITOR_DEVICES_PER_IP_CAP = 20;

export const isVisitorDeviceId = (value: unknown): value is string =>
  typeof value === "string" && value.length === 36 && UUID_PATTERN.test(value);

/**
 * Same-origin only: Sec-Fetch-Site must be "same-origin", or (when the browser
 * did not send it) Origin must match the request host.
 */
export const isSameOriginVisit = (headers: { secFetchSite?: string | null; origin?: string | null; host?: string | null }) => {
  const site = String(headers.secFetchSite || "").trim().toLowerCase();
  if (site) return site === "same-origin";
  const origin = String(headers.origin || "").trim();
  const host = String(headers.host || "").trim().toLowerCase();
  if (!origin || !host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host;
  } catch {
    return false;
  }
};

const LOOPBACK_PEERS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * Client address for the per-address device cap. Nginx overwrites X-Real-IP with
 * remote_addr, so it is trusted only from a loopback peer; X-Forwarded-For is
 * client-controlled and never used.
 */
export const visitClientIp = (peer: string | null | undefined, realIp: string | null | undefined) => {
  const direct = String(peer || "").trim();
  const forwarded = String(realIp || "").trim();
  if (LOOPBACK_PEERS.has(direct) && isIP(forwarded)) return forwarded;
  return direct || "unknown";
};

const BROWSER_UA_PREFIX = /^Mozilla\/5\.0 \(/;
const BROWSER_UA_ENGINE = /AppleWebKit\/|Gecko\//;

/**
 * Beacon-only rule: the UA must look like a real browser ("Mozilla/5.0 (" plus a
 * WebKit/Blink or Gecko engine token) and must not match the shared automation
 * rule. Log-based traffic statistics use only the shared rule.
 */
export const isCountableUserAgent = (ua: unknown) => {
  const value = String(ua || "").trim();
  if (!value || value === "-" || isAutomationUserAgent(value)) return false;
  return BROWSER_UA_PREFIX.test(value) && BROWSER_UA_ENGINE.test(value);
};

const ipv6Groups = (address: string): number[] | null => {
  let text = address;
  const tail: number[] = [];
  const dotted = text.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    if (isIP(dotted[2]) !== 4) return null;
    const [a, b, c, d] = dotted[2].split(".").map(Number);
    tail.push((a << 8) | b, (c << 8) | d);
    text = dotted[1].endsWith("::") ? dotted[1] : dotted[1].slice(0, -1);
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string) => (part ? part.split(":").map((group) => Number.parseInt(group, 16)) : []);
  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  const missing = 8 - tail.length - head.length - rest.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill(0), ...rest, ...tail];
  return groups.length === 8 && groups.every((group) => Number.isInteger(group) && group >= 0 && group <= 0xffff) ? groups : null;
};

/**
 * Network grouping for the per-address device cap (hashed into ip_key):
 * - IPv4: unchanged ("203.0.113.5");
 * - IPv4-mapped IPv6 ("::ffff:203.0.113.5"): the IPv4;
 * - other IPv6: its /64 prefix as four lower-case, zero-padded groups plus "::/64"
 *   ("2a03:2880:f800:1::1" -> "2a03:2880:f800:0001::/64"), so devices rotating
 *   privacy addresses within one /64 share a bucket;
 * - anything else ("unknown", garbage): unchanged.
 */
export const visitNetworkKeySource = (ip: string | null | undefined) => {
  const value = String(ip ?? "");
  const kind = isIP(value);
  if (kind === 4) return value;
  if (kind !== 6) return value;
  const groups = ipv6Groups(value.toLowerCase().replace(/%.*$/, ""));
  if (!groups) return value;
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff)
    return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff].join(".");
  return `${groups.slice(0, 4).map((group) => group.toString(16).padStart(4, "0")).join(":")}::/64`;
};

/** existingDevices = distinct other visitor keys already seen today for this network address. */
export const shouldMarkVisitorSuspect = (existingDevices: number, cap = VISITOR_DEVICES_PER_IP_CAP) =>
  Number(existingDevices) >= cap;
