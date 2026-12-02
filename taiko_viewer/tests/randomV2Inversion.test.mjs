// Run after prepare_tja_runtime.mjs, like the Viewer calculator endpoint tests.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const calculator = fileURLToPath(new URL("../.tja-runtime/calculate.py", import.meta.url));
const fields = ["sub_constant_1", "main_constant", "sub_constant_2", "stamina", "handspeed", "burst", "complex", "rhythm"];
const swap = { 1: "2", 2: "1", 3: "4", 4: "3" };
const invert = score => score.replace(/[1-4]/g, note => swap[note]);

function seededSample(score, probability, seed) {
  return score.replace(/[1-4]/g, note => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32 < probability ? swap[note] : note;
  });
}

function constants(score) {
  const input = "TITLE:Inversion fixture\nBPM:148\nCOURSE:Oni\nLEVEL:9\n#START\n" + score + "\n#END\n";
  const output = execFileSync("/usr/bin/python3", ["-B", calculator, process.execPath, "auto"], { input, timeout: 15000 });
  const [chart] = JSON.parse(output).charts;
  assert.equal(chart.totalNotes, score.match(/[1-4]/g).length);
  assert.deepEqual(Object.keys(chart.constants).sort(), [...fields].sort());
  return chart.constants;
}

test("global Don/Ka inversion preserves all eight Viewer V2 outputs for original and seeded random patterns", () => {
  const original = "1111333311113333,\n".repeat(32) + [
    "1111333311113333,",
    "2222444422224444,",
    "1212343412123434,",
    "1300420011112222,",
    "4431221300042103,",
  ].join("\n").concat("\n").repeat(6);
  const samples = [original, seededSample(original, 0.25, 20261202), seededSample(original, 0.5, 20261202)];
  assert.equal(new Set(samples).size, 3);
  const results = samples.map(score => {
    const before = constants(score), after = constants(invert(score));
    for (const k of fields) {
      assert.ok(Number.isFinite(before[k]) && Number.isFinite(after[k]));
      assert.ok(Math.abs(before[k] - after[k]) <= 1e-10 * Math.max(1, Math.abs(before[k])), k);
    }
    return before;
  });
  assert.ok(results.slice(1).some(row => Math.abs(row.complex - results[0].complex) > 1e-8), JSON.stringify(results));
});
