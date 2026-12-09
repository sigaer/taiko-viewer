// Pure helpers for scripts/reclassify_visit_suspects.ts (no MySQL): select visit
// beacons that the current beacon rule would reject from Nginx access logs,
// bucket them by Beijing day and derive the ip_key candidates to mark suspect.
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";
import { AUTOMATION_UA_PATTERN } from "../server/utils/admin/automation-ua.ts";
import { parseAccessLine } from "../server/utils/admin/traffic-rules.ts";
import { activityDayKey } from "../server/services/user-activity/daily-activity.ts";
import { visitKey } from "../server/services/user-activity/visit-recorder.ts";
import { isCountableUserAgent, visitNetworkKeySource } from "../server/services/user-activity/visit-rules.ts";

export const VISIT_BEACON_PATH = "/api/metrics/visit";
export const UPDATE_BATCH_SIZE = 500;

export type BeaconLogEntry = { day: string; ip: string; ua: string; countable: boolean };

export const isDayKey = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

/** A successful (204) visit beacon line, with its Beijing day; null for anything else. */
export const parseBeaconLine = (line: string): BeaconLogEntry | null => {
  const request = parseAccessLine(line);
  if (!request || request.method !== "POST" || request.path !== VISIT_BEACON_PATH || request.status !== 204) return null;
  return { day: activityDayKey(new Date(request.time)), ip: request.ip, ua: request.ua, countable: isCountableUserAgent(request.ua) };
};

/** Short UA family for summaries: the matched automation token, else the first product token. */
export const userAgentFamily = (ua: string) => {
  const value = String(ua || "").trim();
  if (!value || value === "-") return "(empty)";
  const automation = value.match(AUTOMATION_UA_PATTERN);
  if (automation) return automation[0].toLowerCase();
  return (value.match(/^[^\s/;()]{1,40}/)?.[0] || "(other)").toLowerCase();
};

type DayBucket = {
  crawlerBeacons: number;
  crawlerIps: Set<string>;
  browserIps: Set<string>;
  browserNetworks: Set<string>;
};

/**
 * Collects rejected-UA beacons per day. Browser beacons from the same address are
 * remembered too: their rows cannot be told apart from crawler rows (no UA is
 * stored), so such shared addresses are left untouched.
 */
export const createBeaconCollector = (range: { from: string; to: string }) => {
  const days = new Map<string, DayBucket>();
  const families = new Map<string, number>();
  let lines = 0;
  let beacons = 0;
  const bucket = (day: string) => {
    let entry = days.get(day);
    if (!entry) days.set(day, (entry = { crawlerBeacons: 0, crawlerIps: new Set(), browserIps: new Set(), browserNetworks: new Set() }));
    return entry;
  };
  return {
    add(line: string) {
      lines++;
      const entry = parseBeaconLine(line);
      if (!entry || entry.day < range.from || entry.day > range.to) return;
      beacons++;
      const day = bucket(entry.day);
      if (entry.countable) {
        day.browserIps.add(entry.ip);
        day.browserNetworks.add(visitNetworkKeySource(entry.ip));
        return;
      }
      day.crawlerBeacons++;
      day.crawlerIps.add(entry.ip);
      const family = userAgentFamily(entry.ua);
      families.set(family, (families.get(family) || 0) + 1);
    },
    get lines() { return lines; },
    get beacons() { return beacons; },
    days,
    topFamilies(limit = 10) {
      return [...families.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit);
    }
  };
};

/**
 * ip_key candidates for one day. Rows written before the network grouping used
 * the raw address; newer rows use visitNetworkKeySource (identical for IPv4).
 * Addresses or /64 networks that also sent a browser beacon that day are skipped.
 */
export const candidateIpKeys = (salt: string, day: Pick<DayBucket, "crawlerIps" | "browserIps" | "browserNetworks">) => {
  const keys = new Set<string>();
  let crawlerAddresses = 0;
  let sharedAddresses = 0;
  for (const ip of day.crawlerIps) {
    const network = visitNetworkKeySource(ip);
    const shared = day.browserIps.has(ip) || day.browserNetworks.has(network);
    if (shared) { sharedAddresses++; continue; }
    crawlerAddresses++;
    keys.add(visitKey(salt, "ip", ip));
    keys.add(visitKey(salt, "ip", network));
  }
  return { keys: [...keys], crawlerAddresses, sharedAddresses };
};

export const chunk = <T>(items: readonly T[], size = UPDATE_BATCH_SIZE) => {
  if (!Number.isInteger(size) || size <= 0) throw Error("Invalid batch size");
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  return batches;
};

/** Streams a plain or .gz log file line by line. */
export async function* readLogLines(path: string) {
  const file = createReadStream(path);
  let input: NodeJS.ReadableStream = file;
  if (path.endsWith(".gz")) {
    const gunzip = createGunzip();
    file.on("error", (error) => gunzip.destroy(error));
    input = file.pipe(gunzip);
  }
  const reader = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of reader) yield line;
  } finally {
    reader.close();
    file.destroy();
  }
}
