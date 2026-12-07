import assert from "node:assert/strict";
import test from "node:test";
import { preparePracticeChart } from "../utils/practiceChart.ts";

test("Teratera ending keeps one kusudama head and its original end and timing", () => {
  const source = "COURSE:Easy\nBALLOON:6,10\n#START\n10000001,\n0,\n9,\n09008000,\n0, //106\n#END";
  const result = preparePracticeChart(source);
  assert.equal(result, source.replace("09008000", "00008000"));
  assert.equal(preparePracticeChart(result), result);
});

test("preserves headers, commands, comments, CRLF and separate kusudama", () => {
  const source = "TITLE:999\r\nWAVE:99.ogg\r\n#START\r\n9, // 999\r\n#BPMCHANGE 99\r\n0908,\r\n98,\r\n#END\r\n// 999";
  assert.equal(preparePracticeChart(source), source.replace("0908", "0008"));
});

test("does not mask other overlapping long notes or carry state across courses and branches", () => {
  const source = "#START\n5798,\n9,\n#END\nCOURSE:Hard\n#START\n98,\n#BRANCHSTART p,50,80\n#N\n9,\n#E\n98,\n#M\n98,\n#BRANCHEND\n#END";
  assert.equal(preparePracticeChart(source), source);
});
