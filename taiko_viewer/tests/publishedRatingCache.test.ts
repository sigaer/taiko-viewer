import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

test("ratings and the calculator table are read once per release", async () => {
  const state = { revision: "r1", score: 8.1, datasets: 0, tables: 0, documents: 0 };
  (globalThis as Record<string, unknown>).__ratings = state;
  const hook = registerHooks({
    load(url, context, next) {
      if (!url.endsWith("/da2/connection.ts")) return next(url, context);
      return { shortCircuit: true, format: "module", source: `
        const state = globalThis.__ratings;
        const meta = () => ({ const_table: { const_to_score: { "8.1": state.score } } });
        const sql = (parts, ...values) => {
          const text = parts.join("?");
          if (text.includes("FROM catalog.release")) return Promise.resolve([{ revision: state.revision, created_at: "2026-12-23T00:00:00Z" }]);
          if (text.includes("da2_slim.song_data_item")) return Promise.resolve([{ ordinal: 0, attributes: { id: 1, shelf_status: 0 } }]);
          if (text.includes("AS id")) return Promise.resolve([{ id: String(values[0].id) }]);
          if (text.startsWith("COALESCE")) return { id: values[1] };
          if (text.includes("rating_document")) { state.documents++; return Promise.resolve([{ document: { ...meta(), songs: {} } }]); }
          if (text.includes("AS table")) { state.tables++; return Promise.resolve([{ table: meta().const_table }]); }
          if (text.includes("WHERE song_id")) return Promise.resolve([{ attributes: { id: values[0], level: 4 } }]);
          if (text.includes("da2_catalog.rating_item")) {
            state.datasets++;
            return Promise.resolve([{ ordinal: "0", attributes: meta() }, { ordinal: "1", attributes: { id: 1, level: 4 } }]);
          }
          throw Error("Unexpected query " + text);
        };
        export const transaction = (domain, action) => action(sql, "run");
      ` };
    }
  });
  const [catalog, publication] = await Promise.all([
    import("../server/infrastructure/da2/catalog.ts"), import("../server/infrastructure/da2/publication-catalog.ts")
  ]).finally(() => hook.deregister());
  const dataset = () => catalog.catalogDataset("rating_structured_with_ids.json", 1 << 20, 100);
  const first = await dataset();
  assert.equal((await dataset()).rows, first.rows, "the same release returns the same rows");
  assert.throws(() => { (first.rows[1] as { level: number }).level = 5; }, TypeError, "shared rows are read-only");
  const bytes = await publication.publicDataset("rating_structured_with_ids");
  assert.equal(await publication.publicDataset("rating_structured_with_ids"), bytes);
  const calculator = async () => (await catalog.publishedSong(1, "calculator" as never) as { constTable?: object }).constTable;
  assert.equal(await calculator(), await calculator());
  assert.deepEqual([state.datasets, state.documents, state.tables], [1, 1, 1]);

  Object.assign(state, { revision: "r2", score: 9 });
  assert.notEqual((await dataset()).digest, first.digest, "a new release is visible at once");
  assert.match(String(await publication.publicDataset("rating_structured_with_ids")), /"8.1":9/);
  assert.deepEqual(await calculator(), { const_to_score: { "8.1": 9 } });
  assert.deepEqual([state.datasets, state.documents, state.tables], [2, 2, 2]);
});
