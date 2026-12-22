/** Offline timing features using the repository's pinned TJA parser. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseTJA, getEffectiveBpm, type ParsedChart } from '../../taiko_viewer/vendor/tja/TJARenderer/src/tja-parser';

const names: Record<string, string> = { '0': 'easy', '1': 'normal', '2': 'hard', '3': 'oni', '4': 'edit' };
const rounded = (n: number) => Math.round(n * 1e6) / 1e6;

function risks(text: string): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  const starts = new Map<string, number>();
  let course = '', active = false, pending = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split('//')[0].trim();
    if (/^COURSE:/i.test(line)) {
      course = line.slice(7).trim().toLowerCase();
      course = names[course] || course;
      result.set(course, result.get(course) || new Set());
      active = false;
    } else if (/^#START(?:\s|$)/i.test(line)) {
      active = true; pending = '';
      if (/^#START$/i.test(line)) starts.set(course, (starts.get(course) || 0) + 1);
    } else if (/^#END$/i.test(line)) active = false;
    else if (active && course) {
      const issues = result.get(course)!;
      if (/^#(?:DELAY|NEXTSONG|BPM:)(?:\s|$|\d|-)/i.test(line)) issues.add('unsupported_timing_command');
      if (/^#MEASURE\s/i.test(line) && pending) issues.add('mid_bar_measure_change');
      if (line && !line.startsWith('#') && !/^EXAM/i.test(line)) {
        if (/[^0-9,\s]/.test(line)) issues.add('unsupported_note_token');
        pending = (pending + line).split(',').at(-1) || '';
      }
    }
  }
  for (const [key, count] of starts) if (count > 1) result.get(key)?.add('duplicate_single_course');
  return result;
}

function peak(times: number[], width: number) {
  let right = 0, count = 0, start = 0;
  for (let left = 0; left < times.length; left++) {
    while (right < times.length && times[right] < times[left] + width - 1e-9) right++;
    if (right - left > count) { count = right - left; start = times[left]; }
  }
  return { notes: count, notesPerSecond: rounded(count / width), startSeconds: rounded(start), windowSeconds: width };
}

export function chartTiming(chart: ParsedChart, branched: boolean): Record<string, unknown> {
  const times: number[] = [], rolls: number[] = [];
  let now = 0, open: { type: string, start: number } | null = null;
  let balloonEvents = 0, malformedLongNotes = false, steps = 0;
  for (let b = 0; b < chart.bars.length; b++) {
    const bar = chart.bars[b], params = chart.barParams[b];
    if (!params || !Number.isFinite(params.measureRatio) || params.measureRatio <= 0) throw new Error('invalid_measure');
    const slots = Math.max(1, bar.length);
    for (let i = 0; i < slots; i++) {
      if (++steps > 250000) throw new Error('subdivision_limit');
      const bpm = getEffectiveBpm(params, i);
      if (!Number.isFinite(bpm) || bpm <= 0) throw new Error('invalid_bpm');
      const token = bar[i];
      if (['1', '2', '3', '4'].includes(token)) {
        if (open) malformedLongNotes = true;
        times.push(now);
      } else if (['5', '6', '7', '9'].includes(token)) {
        if (open) malformedLongNotes = true;
        open = { type: token, start: now };
        if (['7', '9'].includes(token)) balloonEvents++;
      } else if (token === '8') {
        if (!open) malformedLongNotes = true;
        else if (['5', '6'].includes(open.type)) rolls.push(now - open.start);
        open = null;
      }
      now += 240 * params.measureRatio / bpm / slots;
    }
  }
  if (!times.length || now <= 0 || now > 1200) throw new Error('invalid_chart_duration');
  if (times.length > 20000) throw new Error('note_count_limit');
  if (open) malformedLongNotes = true;
  const balloonVerified = !malformedLongNotes && (!branched || balloonEvents === 0)
    && chart.balloonCounts.length === balloonEvents && chart.balloonCounts.every(n => Number.isInteger(n) && n > 0);
  const parts = [0, 0, 0];
  for (const t of times) parts[Math.min(2, Math.floor(t / now * 3))]++;
  return {
    status: 'ready', notes: times.length, chartDurationSeconds: rounded(now),
    firstJudgeSeconds: rounded(times[0]), lastJudgeSeconds: rounded(times.at(-1)!),
    judgeSpanSeconds: rounded(times.at(-1)! - times[0]),
    meanNotesPerSecond: rounded(times.length / now),
    peakDensity: { '1s': peak(times, 1), '5s': peak(times, 5), '15s': peak(times, 15) },
    thirdsDensity: parts.map(n => rounded(n / (now / 3))),
    yellowRollSeconds: malformedLongNotes ? null : rounded(rolls.reduce((a, b) => a + b, 0)),
    yellowRollDurations: malformedLongNotes ? null : rolls.map(rounded),
    balloonHits: balloonVerified ? chart.balloonCounts.reduce((a, b) => a + b, 0) : null,
    balloonCounts: balloonVerified ? chart.balloonCounts : null,
    balloonStatus: balloonVerified ? 'verified_single_branch' : 'unresolved_header_or_long_note_structure',
    longNoteStructureValid: !malformedLongNotes,
  };
}

export function analyzeTimelines(text: string) {
  if (Buffer.byteLength(text) > 512 * 1024) throw new Error('tja_size_limit');
  text = text.replace(/^\uFEFF/, '');
  const parsed = parseTJA(text), warnings = risks(text), output: Record<string, any> = {};
  for (const [key, candidate] of Object.entries(parsed)) {
    const course = names[key] || key;
    if (!['easy', 'normal', 'hard', 'oni', 'edit'].includes(course)) continue;
    if (output[course]) { output[course] = { status: 'unavailable', reason: 'duplicate_course_alias' }; continue; }
    const selected = candidate.playerSides ? candidate.playerSides.single : candidate;
    if (!selected) { output[course] = { status: 'unavailable', reason: 'single_player_course_missing' }; continue; }
    const branch = selected.branches ? 'master' : 'unbranched';
    const leaf = selected.branches ? selected.branches.master : selected;
    if (!leaf) { output[course] = { status: 'unavailable', reason: 'master_branch_missing' }; continue; }
    const risk = [...(warnings.get(course) || [])];
    // The pinned parser intentionally ignores DELAY. Never claim its timing is exact.
    if (!Number.isFinite(Number(leaf.headers.BPM)) || Number(leaf.headers.BPM) <= 0) risk.push('missing_bpm_header');
    if (risk.length) { output[course] = { status: 'unavailable', reason: risk.join(','), branch }; continue; }
    try { output[course] = { ...chartTiming(leaf, !!selected.branches), branch, course: candidate.playerSides ? `${course}_single` : course }; }
    catch (error) { output[course] = { status: 'unavailable', reason: (error as Error).message, branch }; }
  }
  return output;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const bytes = readFileSync(0);
  if (bytes.length > 512 * 1024) throw new Error('tja_size_limit');
  process.stdout.write(JSON.stringify(analyzeTimelines(bytes.toString('utf8'))));
}
