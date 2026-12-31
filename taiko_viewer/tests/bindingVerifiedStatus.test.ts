import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { isBindingVerified, requiresBindingReverification } from "../server/internal/account/legacy-binding.ts";
import type { BindingRow } from "../server/internal/account/binding-read.ts";

// The summary needs no song catalog; stub the one Nuxt alias import that shared.ts makes.
const hooks = registerHooks({
  resolve: (specifier, context, next) => specifier === "~/server/services/content/songs"
    ? { url: "data:text/javascript,export const getIndexedSongCatalog = () => { throw Error('unused'); };", shortCircuit: true }
    : next(specifier, context)
});
const { sanitizeBinding } = await import("../server/internal/account/shared.ts");
hooks.deregister();

const row = (extra: Partial<BindingRow> = {}): BindingRow => ({
  id: 1, user_id: 7, taiko_id: "10000001", source: "wahlap", manual_account_id: null, is_current: 1,
  verified_title: "验证称号", verified_titleplate_id: 1, mydon_showcase_layout: "nickname",
  created_at: "2026-12-31T00:00:00.000Z", updated_at: "2026-12-31T00:00:00.000Z", ...extra
});

test("a binding migrated from QQ without a verified title is unverified but still syncs", () => {
  for (const source of ["wahlap", "hiroba"] as const) {
    const migrated = row({ source, verified_title: null, verified_titleplate_id: null });
    assert.equal(isBindingVerified(migrated), false);
    assert.equal(requiresBindingReverification(migrated), false);
    const summary = sanitizeBinding(migrated);
    assert.equal(summary.isVerified, false);
    assert.equal(summary.canExternalSync, true);
    assert.equal(summary.requiresReverification, undefined);
  }
});

test("a stored title verifies a synced binding, including an empty title", () => {
  assert.equal(sanitizeBinding(row()).isVerified, true);
  assert.equal(sanitizeBinding(row({ source: "hiroba" })).isVerified, true);
  assert.equal(sanitizeBinding(row({ verified_title: "" })).isVerified, true);
});

test("a nickname stored as an ID stays unverified and cannot sync", () => {
  const summary = sanitizeBinding(row({ taiko_id: "中文旧绑定" }));
  assert.equal(summary.isVerified, false);
  assert.equal(summary.requiresReverification, true);
  assert.equal(summary.canExternalSync, false);
});

test("a manual binding is verified by its own manual account, not by a title", () => {
  const id = "980000000000000001";
  const manual = { source: "manual", taiko_id: id, verified_title: null } as const;
  assert.equal(sanitizeBinding(row({ ...manual, manual_account_id: id })).isVerified, true);
  assert.equal(sanitizeBinding(row({ ...manual, manual_account_id: null })).isVerified, false);
});
