import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createPublicationRetention } from "../server/services/growth-history/retention.ts";

function clocked<T>(ttlMs: number, limit: number) {
  let now = 1_000;
  const timers: Array<{ at: number; task: () => void }> = [];
  const store = createPublicationRetention<T>({ ttlMs, limit, now: () => now, schedule: (task, delayMs) => { timers.push({ at: now + delayMs, task }); } });
  const advance = (ms: number) => {
    now += ms;
    for (const timer of timers.splice(0)) timer.at <= now ? timer.task() : timers.push(timer);
  };
  return { store, advance };
}

test("a retained result is served until it expires, and is dropped without being asked for", () => {
  const { store, advance } = clocked<{ id: number }>(30_000, 4);
  const value = { id: 1 };
  store.set("account:commit-a", value);
  advance(29_999);
  assert.equal(store.get("account:commit-a"), value);
  advance(2);
  // The timer alone clears it: nothing may keep an idle server holding account data.
  assert.equal(store.size, 0);
  assert.equal(store.get("account:commit-a"), undefined);
});

test("an expired entry is never served even if its timer has not run", () => {
  let now = 0;
  const store = createPublicationRetention<number>({ ttlMs: 10, limit: 4, now: () => now, schedule: () => undefined });
  store.set("k", 1);
  now = 10;
  assert.equal(store.get("k"), undefined);
  assert.equal(store.size, 0);
});

test("a new publication is a different key, and the oldest entries leave first", () => {
  const { store } = clocked<string>(30_000, 2);
  store.set("account:commit-a", "a");
  store.set("account:commit-b", "b");
  assert.equal(store.get("account:commit-b"), "b");
  assert.equal(store.get("other:commit-a"), undefined);
  store.set("account:commit-c", "c");
  assert.equal(store.size, 2);
  assert.equal(store.get("account:commit-a"), undefined);
  assert.equal(store.get("account:commit-c"), "c");
});

test("refreshing a key restarts its lifetime and an old timer cannot remove the new value", () => {
  const { store, advance } = clocked<string>(30_000, 4);
  store.set("k", "first");
  advance(20_000);
  store.set("k", "second");
  advance(15_000);
  assert.equal(store.get("k"), "second");
  advance(15_001);
  assert.equal(store.get("k"), undefined);
});

test("history replay and growth computation are kept per score publication inside the caller's lease", () => {
  const evidence = readFileSync(new URL("../server/services/growth-history/evidence.ts", import.meta.url), "utf8");
  const loader = evidence.slice(evidence.indexOf("export function loadGrowthScoreEvidence"), evidence.indexOf("/** Metadata validation is local"));
  // The retained replay is looked up only after the account's lease is held, by its commit.
  assert.match(loader, /withDomainScoreRead\(taikoId, async \(\) => \{\s*const commit = scorePublication\(taikoId\)\?\.commitId;/);
  assert.match(loader, /const retained = commit \? retainedEvidence\.get\(key\) : undefined;/);
  assert.match(loader, /if \(commit && retainable\(evidence\)\) retainedEvidence\.set\(key, evidence\);/);
  // A replay with unreadable files is not kept: the next request must try again.
  assert.match(evidence, /const retainable = \(evidence: GrowthScoreEvidence\) => !evidence\.invalidFiles/);

  const overview = readFileSync(new URL("../server/services/account/growth.ts", import.meta.url), "utf8");
  assert.match(overview, /const key = `\$\{taikoId\}:\$\{commit\}:\$\{modelRevision\}:\$\{mode\}`;/);
  assert.match(overview, /if \(!commit \|\| !modelRevision\) return \{ result: runGrowthPythonJson\(taikoId, mode, 3\), retained: false \};/);
  // The computation starts before the history replay is awaited.
  const start = overview.indexOf("const computation = computeGrowth(");
  const replay = overview.indexOf("await Promise.all([catalogPromise, evidencePromise])");
  assert.ok(start > 0 && replay > start);
  // A failed computation is not kept.
  assert.doesNotMatch(overview, /catch\([^)]*\)\s*=>\s*\{?\s*retainedComputation\.set/);
});
