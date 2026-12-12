import { test } from "node:test";
import assert from "node:assert/strict";
import { chartTimeline } from "../server/services/content/chartTimeline.ts";
import { chartClock, chartDensity } from "../utils/chartDensity.ts";

const chart = (data: string) => chartTimeline("BPM:120\nOFFSET:-2.1\nCOURSE:Oni\n#START\n" + data + "\n#END", 4, "single");

test("seconds, empty measures and mid-measure tempo, delay and GOGO changes share one clock", () => {
  const value = chart(",\n12\n#GOGOSTART\n#DELAY 0.25\n#BPMCHANGE 240\n34,\n#MEASURE 3/4\n1\n#GOGOEND\n2,")!;
  assert.equal(value.duration, 4.5);
  assert.deepEqual(value.measures, [0, 2, 3.75]);
  assert.deepEqual(value.notes, [[2, 1], [2.5, 2], [3.25, 3], [3.5, 4], [3.75, 1], [4.125, 2]]);
  assert.deepEqual(value.gogo, [[3, 4.125]]);
  assert.deepEqual(chartDensity(value), { bins: [0, 0, 2, 3, 1], total: 6, average: 6 / 4.5, peak: 3 });
});

test("big hits count once, rolls and balloons retain their extent without increasing density", () => {
  const value = chart("1250,0083,6780,9908,AB04,")!;
  assert.deepEqual(value.notes.filter(([, kind]) => kind >= 5), [[1, 5, 3], [4, 6], [4.5, 7, 5], [6, 9, 7.5]]);
  assert.deepEqual(chartDensity(value), { bins: [2, 0, 0, 1, 0, 0, 0, 0, 2, 1], total: 6, average: 0.6, peak: 2 });
});

test("player selection works in either order, missing and duplicate charts stay unavailable", () => {
  const text = "BPM:120\r\nCOURSE:3\n#START // solo\n1,\n#END\n#START P1\n2,\n#END\n#START P2\n3,\n#END";
  for (const [index, side] of ["single", "p1", "p2"].entries()) {
    assert.deepEqual(chartTimeline(text, 4, side)?.notes, [[0, index + 1]]);
  }
  assert.equal(chartTimeline(text, 5, "single"), null);
  assert.equal(chartTimeline(text + "\n#START\n4,\n#END", 4, "single"), null);
  assert.equal(chart("1"), null);
  assert.equal(chart("#BPMCHANGE 0\n1,"), null);
  assert.equal(chart("#MEASURE 8/0\n1,"), null);
});

test("select one route per branch section and close GOGO at chart end", () => {
  const value = chart("#BRANCHSTART p,50,80\n#N\n11,\n#E\n22,\n#M\n3,\n#BRANCHEND\n#GOGOSTART\n4,\n#BRANCHSTART p,30,101\n#N\n1,\n#E\n2,")!;
  assert.equal(value.branched, true);
  assert.deepEqual(value.notes, [[0, 3], [2, 4], [4, 2]]);
  assert.deepEqual(value.gogo, [[2, 6]]);
});

test("rounding prevents drift across whole-second boundaries", () => {
  const value = chart("#BPMCHANGE 180\n" + "1111,".repeat(45))!;
  assert.equal(chartClock(value.duration), "1:00");
  assert.deepEqual(chartDensity(value).bins, Array(60).fill(3));
});
