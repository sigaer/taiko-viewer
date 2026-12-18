import { test } from "node:test";
import assert from "node:assert/strict";
import { buildV1ConstantsRows, queryV1Constants } from "../utils/v1Constants.ts";

const songs = [
  { id: 1357, song_name: "初音未来的激唱", song_name_jp: "初音ミクの激唱" },
  { id: 2, song_name: "天体观测" },
  { id: 3, song_name: "无定数" }
];
const entries = [
  { id: 1357, level: 4, combo: 703, score: 9.9, 体力: 24.84, 高速处理: 46.35, 节奏处理: 4.92, 复合处理: 0.8, 曲名: "初音ミクの激唱" },
  { id: 1357, level: 5, combo: 999, score: 10.1, 体力: 51.09, 高速处理: 46.35, 节奏处理: 5.2, 复合处理: 31.14 },
  { id: "2", level: "4", combo: "406", score: "3.5", 体力: "" },
  { id: 2, level: 4, combo: 406, score: 3.6 },
  { id: 2, level: 3, combo: 268, score: 1.2 },
  { id: 3, level: 4, combo: 100, score: null },
  { id: 99, level: 4, combo: 100, score: 5 }
];
const rows = buildV1ConstantsRows(entries, songs);

test("rows are the catalogue's 魔王 and 里 charts that carry a constant, once each, with numeric ids", () => {
  assert.deepEqual(rows.map((row) => [row.id, row.difficulty, row.constant, row.totalNotes]), [[1357, "oni", 9.9, 703], [1357, "edit", 10.1, 999], [2, "oni", 3.5, 406]]);
  assert.deepEqual(rows[0], { id: 1357, songName: "初音未来的激唱", songNameJp: "初音ミクの激唱", difficulty: "oni", totalNotes: 703, constant: 9.9, stamina: 24.84, speed: 46.35, rhythm: 4.92, complex: 0.8 });
  assert.equal(rows[2]!.stamina, null);
});

test("the default is constant, highest first; missing values stay last in both directions", () => {
  const first = queryV1Constants(rows);
  assert.deepEqual([first.total, first.page, first.pageSize, first.sortBy, first.sortOrder], [3, 1, 50, "constant", "desc"]);
  assert.deepEqual(first.items.map((row) => row.constant), [10.1, 9.9, 3.5]);
  for (const sortOrder of ["asc", "desc"]) assert.equal(queryV1Constants(rows, { sortBy: "stamina", sortOrder }).items.at(-1)!.id, 2);
  assert.deepEqual(queryV1Constants(rows, { sortBy: "id" }).items.map((row) => [row.id, row.difficulty]), [[2, "oni"], [1357, "oni"], [1357, "edit"]]);
});

test("keyword matches the id, either title or an alias; difficulty and paging apply", () => {
  assert.equal(queryV1Constants(rows, { keyword: "ミクの" }).total, 2);
  assert.equal(queryV1Constants(rows, { keyword: "135", difficulty: "edit" }).items[0]!.constant, 10.1);
  const alias = queryV1Constants(rows, { keyword: "ＴＴ" }, (id) => (id === 2 ? "tt" : null));
  assert.deepEqual(alias.items.map((row) => [row.id, row.matchedAlias]), [[2, "tt"]]);
  assert.equal(queryV1Constants(rows, { keyword: "没有" }).total, 0);
  assert.deepEqual(queryV1Constants(rows, { page: 2, pageSize: 25 }).items, []);
  assert.equal(queryV1Constants(rows, { sortBy: "nope", pageSize: 7, page: -3 }).pageSize, 50);
});
