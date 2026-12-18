import type { ChartTimeline } from "../../../types/chartTimeline";

const courses = ["EASY", "NORMAL", "HARD", "ONI", "EDIT"];
const rounded = (time: number) => Math.round(time * 1e6) / 1e6;

// A single COURSE can contain a solo chart and both players, in either order.
function selectCourse(text: string, difficulty: number, side: string) {
  let bpm = 0;
  let course = "";
  let selected: string[] | undefined;
  let result: { bpm: number; lines: string[] } | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split("//", 1)[0]!.trim().toUpperCase();
    if (!line) continue;
    if (selected) {
      if (line === "#END") {
        if (result) return null;
        result = { bpm, lines: selected };
        selected = undefined;
      } else selected.push(line);
    } else if (line.startsWith("BPM:")) {
      bpm = Number(line.slice(4));
    } else if (line.startsWith("COURSE:")) {
      const name = line.slice(7).trim();
      course = name === "URA" ? "EDIT" : /^[0-4]$/.test(name) ? courses[Number(name)]! : name;
    } else if (course === courses[difficulty - 1] && /^#START(?:\s|$)/.test(line)) {
      const player = line.slice(6).trim().toLowerCase() || "single";
      if (player === side) selected = [];
    }
  }
  return selected ? null : result;
}

// Match the catalog image's M → E → N preference for each section independently.
function selectRoute(lines: string[]) {
  const route: string[] = [];
  let branches: Record<string, string[]> | undefined;
  let target = route;
  const finish = () => {
    if (!branches) return;
    for (const line of branches.M ?? branches.E ?? branches.N ?? []) route.push(line);
    branches = undefined;
    target = route;
  };
  for (const line of lines) {
    if (line.startsWith("#BRANCHSTART")) {
      finish();
      branches = {};
    } else if (line === "#BRANCHEND") finish();
    else if (branches && /^#[NEM]$/.test(line)) target = branches[line[1]!] = [];
    else target.push(line);
  }
  finish();
  return route;
}

// The image parser lays out measures in beats. For playback time, preserve command
// order even when DELAY, BPM and GOGO change at the same subdivision.
export function chartTimeline(text: string, difficulty: number, side: string): ChartTimeline | null {
  const chart = selectCourse(text, difficulty, side);
  if (!chart || !(chart.bpm > 0)) return null;
  const branched = chart.lines.some(line => line.startsWith("#BRANCHSTART"));
  const bins: number[] = [];
  const notes: number[] = [];
  let hits = 0;
  const beatMap: ChartTimeline["beatMap"] = [[0, 0]];
  let beats = 0;
  let measures = 0;
  const gogo: ChartTimeline["gogo"] = [];
  let bpm = chart.bpm;
  let ratio = 1;
  let time = 0;
  let start: number | undefined;
  let slots = "";
  const commands: { index: number; line: string }[] = [];

  function command(line: string) {
    const [name, value] = line.split(/[\s:]+/);
    if (name === "#BPMCHANGE" || name === "#BPM") {
      beatMap.push([rounded(time), rounded(beats)]);
      bpm = Number(value);
    }
    if (name === "#MEASURE") {
      const [top, bottom] = (value || "").split("/").map(Number);
      ratio = top! / bottom!;
    }
    if (name === "#DELAY") {
      beatMap.push([rounded(time), rounded(beats)]);
      time += Number(value);
      beatMap.push([rounded(time), rounded(beats)]);
    }
    if (name === "#GOGOSTART") start ??= rounded(time);
    if (name === "#GOGOEND" && start !== undefined) {
      if (start < rounded(time)) gogo.push([start, rounded(time)]);
      start = undefined;
    }
  }

  function measure() {
    const count = Math.max(1, slots.length);
    let next = 0;
    for (let i = 0; i <= count; i++) {
      while (commands[next]?.index === i) command(commands[next++]!.line);
      if (!Number.isFinite(time) || time < 0 || time > 3600 || !(bpm > 0 && ratio > 0)) return false;
      if (i === count) break;
      if (i === 0) measures++;
      // The sheet already contains all note graphics. Transfer just the time of
      // every hit and the tempo changes needed to locate the cursor.
      if (/[1234]/.test(slots[i] || "0")) {
        const second = Math.floor(rounded(time));
        bins[second] = (bins[second] || 0) + 1;
        notes.push(Math.round(time * 1000));
        hits++;
      }
      beats += 4 * ratio / count;
      time += 240 * ratio / bpm / count;
    }
    slots = "";
    commands.length = 0;
    return true;
  }

  for (const line of branched ? selectRoute(chart.lines) : chart.lines) {
    if (line.startsWith("#")) {
      commands.push({ index: slots.length, line });
      continue;
    }
    const data = line.replace(/\s/g, "").replaceAll("A", "3").replaceAll("B", "4");
    if (!/^[0-9,]+$/.test(data)) return null;
    for (const token of data) {
      if (token !== ",") slots += token;
      else if (!measure() || measures > 10000 || hits > 30000) return null;
    }
  }
  if (slots || !measures || !time || beats <= 0) return null;
  const duration = rounded(time);
  if (start !== undefined && start < duration) gogo.push([start, duration]);
  beatMap.push([duration, rounded(beats)]);
  const count = Math.ceil(duration);
  for (let i = 0; i < count; i++) bins[i] ??= 0;
  return { duration, bins, notes, beatMap, gogo, branched };
}
