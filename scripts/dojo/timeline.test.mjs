import assert from 'node:assert/strict';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

if (!process.env.DOJO_TIMELINE_MODULE) throw new Error('Set DOJO_TIMELINE_MODULE to the isolated compiled helper');
const { analyzeTimelines } = await import(pathToFileURL(process.env.DOJO_TIMELINE_MODULE));
const chart = body => `TITLE:Fixture\nBPM:120\nCOURSE:Oni\nLEVEL:3\nBALLOON:4\n#START\n${body}\n#END\n`;

test('chart grid duration, half-open density windows and yellow/balloon separation', () => {
  const result = analyzeTimelines(chart('1111,\n5008,\n7008,' )).oni;
  assert.equal(result.status, 'ready');
  assert.equal(result.notes, 4);
  assert.equal(result.chartDurationSeconds, 6);
  assert.equal(result.peakDensity['1s'].notes, 2);
  assert.equal(result.yellowRollSeconds, 1.5);
  assert.equal(result.balloonHits, 4);
});

test('mid-bar BPM changes are integrated per subdivision', () => {
  const result = analyzeTimelines(chart('11\n#BPMCHANGE 240\n11,')).oni;
  assert.equal(result.chartDurationSeconds, 1.5);
  assert.equal(result.notes, 4);
});

test('measure ratios and empty bars contribute to chart duration', () => {
  const result = analyzeTimelines(chart('#MEASURE 3/4\n111,\n,')).oni;
  assert.equal(result.chartDurationSeconds, 3);
});

test('unsupported delay is unavailable rather than silently excluded', () => {
  const result = analyzeTimelines(chart('1111,\n#DELAY 1\n1111,')).oni;
  assert.equal(result.status, 'unavailable');
  assert.match(result.reason, /unsupported_timing_command/);
});

test('master branch selected explicitly', () => {
  const result = analyzeTimelines(chart('1111,\n#BRANCHSTART p,50,80\n#N\n1000,\n#E\n1100,\n#M\n1111,\n#BRANCHEND')).oni;
  assert.equal(result.notes, 8);
  assert.equal(result.branch, 'master');
});

test('P1/P2 cannot substitute for a single-player chart', () => {
  const result = analyzeTimelines('BPM:120\nCOURSE:Oni\nSTYLE:Double\n#START P1\n1111,\n#END\n#START P2\n1111,\n#END').oni;
  assert.equal(result.status, 'unavailable');
  assert.equal(result.reason, 'single_player_course_missing');
});

test('invalid balloon header cannot supply balloon credit', () => {
  const result = analyzeTimelines(chart('1111,\n7008,').replace('BALLOON:4', 'BALLOON:4,5')).oni;
  assert.equal(result.balloonHits, null);
});

test('course-local risk does not poison another difficulty', () => {
  const text = chart('1111,') + '\nCOURSE:Easy\n#START\n#DELAY 1\n1111,\n#END';
  const result = analyzeTimelines(text);
  assert.equal(result.oni.status, 'ready');
  assert.equal(result.easy.status, 'unavailable');
});

test('numeric course aliases accepted, duplicate aliases refused', () => {
  assert.equal(analyzeTimelines(chart('1111,').replace('COURSE:Oni', 'COURSE:3')).oni.notes, 4);
  const result = analyzeTimelines(chart('1111,') + '\nCOURSE:3\n#START\n1111,\n#END');
  assert.equal(result.oni.reason, 'duplicate_course_alias');
});
