import { chartBeat, chartCrop, locateRows } from "../utils/chartRows.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chartTimeline } from "../server/services/content/chartTimeline.ts";
import { chartClock, chartDensity } from "../utils/chartDensity.ts";

const chart = (data: string) => chartTimeline("BPM:120\nOFFSET:-2.1\nCOURSE:Oni\n#START\n" + data + "\n#END", 4, "single");

test("seconds, empty measures and mid-measure tempo, delay and GOGO changes share one clock", () => {
  const value = chart(",\n12\n#GOGOSTART\n#DELAY 0.25\n#BPMCHANGE 240\n34,\n#MEASURE 3/4\n1\n#GOGOEND\n2,")!;
  assert.equal(value.duration, 4.5);
  assert.deepEqual(value.beatMap, [[0, 0], [3, 6], [3.25, 6], [3.25, 6], [4.5, 11]]);
  assert.deepEqual(value.gogo, [[3, 4.125]]);
  assert.deepEqual(chartDensity(value), { bins: [0, 0, 2, 3, 1], total: 6, average: 6 / 4.5, peak: 3 });
});

test("big hits count once, rolls and balloons do not increase density", () => {
  const value = chart("1250,0083,6780,9908,AB04,")!;
  assert.deepEqual(chartDensity(value), { bins: [2, 0, 0, 1, 0, 0, 0, 0, 2, 1], total: 6, average: 0.6, peak: 2 });
});

test("player selection works in either order, missing and duplicate charts stay unavailable", () => {
  const text = "BPM:120\r\nCOURSE:3\n#START // solo\n1,\n#END\n#START P1\n22,\n#END\n#START P2\n333,\n#END";
  for (const [index, side] of ["single", "p1", "p2"].entries()) {
    assert.deepEqual(chartTimeline(text, 4, side)?.bins.reduce((a,b) => a+b), index + 1);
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
  assert.deepEqual(value.bins, [1, 0, 1, 0, 1, 0]);
  assert.deepEqual(value.gogo, [[2, 6]]);
});

test("rounding prevents drift across whole-second boundaries", () => {
  const value = chart("#BPMCHANGE 180\n" + "1111,".repeat(45))!;
  assert.equal(chartClock(value.duration), "1:00");
  assert.deepEqual(chartDensity(value).bins, Array(60).fill(3));
});

test("cursor follows beats through tempo changes, pauses, line wraps and branch lanes", () => {
  const { beatMap } = chart("12\n#DELAY 1\n#BPMCHANGE 240\n34,12,")!;
  assert.equal(chartBeat(beatMap, 1.5), 2);
  assert.equal(chartBeat(beatMap, 2.25), 3);
  assert.equal(chartBeat(beatMap, 2.5), 4);
  const rows = locateRows([80, 144], [240, 432], 224, 8);
  assert.deepEqual(chartCrop(rows, 3, 400), { top: 62, height: 50, width: 240, left: 0, cursor: 168 });
  assert.deepEqual(chartCrop(rows, 4, 400), { top: 126, height: 98, width: 320, left: 0, cursor: 24 });
  assert.equal(chartCrop(rows, 8, 400)?.cursor, 160);
  assert.deepEqual(locateRows([80], [816], 125, 16), []);
});
