import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

test("single songs come from the catalogue of the active revision without rebuilding it", async () => {
  const state = { revision: "r1", title: "旧", builds: 0 };
  (globalThis as Record<string, unknown>).__catalog = state;
  const hook = registerHooks({
    load(url, context, next) {
      if (!url.endsWith("/da2/connection.ts")) return next(url, context);
      return { shortCircuit: true, format: "module", source: `
        const state = globalThis.__catalog;
        const sql = (parts, ...values) => {
          const text = parts.join("?");
          if (text.includes("SELECT revision FROM catalog.release")) return Promise.resolve([{ revision: state.revision }]);
          if (text.includes("da2_slim.song_data_item")) {
            state.builds++;
            return Promise.resolve([1, 1530].map((id, ordinal) => ({ ordinal, attributes: { id, song_name: state.title, shelf_status: 0 } })));
          }
          if (text.includes("AS id")) return Promise.resolve([{ id: values[0].id === 100138 ? "1530" : String(values[0].id) }]);
          if (text.startsWith("COALESCE")) return { id: values[1] };
          if (text.includes("da2_catalog.rating_item")) return Promise.resolve([{ attributes: { id: values[0], level: 4 } }]);
          throw Error("Unexpected query " + text);
        };
        export const transaction = (domain, action) => action(sql, "run");
      ` };
    }
  });
  const { publishedSong } = await import("../server/infrastructure/da2/catalog.ts").finally(() => hook.deregister());

  assert.equal((await publishedSong(1)).song?.song_name, "旧");
  assert.equal((await publishedSong(100138)).song?.id, 1530, "legacy ids resolve");
  assert.deepEqual(await publishedSong(9), { song: null, ratingEntries: [] });
  assert.deepEqual((await publishedSong(1, true)).ratingEntries, [{ id: 1, level: 4 }]);
  assert.equal(state.builds, 1);

  Object.assign(state, { revision: "r2", title: "新" });
  assert.equal((await publishedSong(1)).song?.song_name, "新", "a new release is visible at once");
  assert.equal(state.builds, 2);
});
