import type { ChartTimeline } from "../types/chartTimeline";

// Whole-second counts alias: 200 BPM sixteenths are 13.33 hits a second and read 14, 13, 13, 14 … Each hit is
// instead spread over a raised-cosine window (± 1 s, one second wide at half height), so a steady stream reads its
// true rate at any millisecond and a change of rhythm still shows within a second.
const SPAN = 1;

/** Hits per second around `time` (seconds); `times` ascending, in seconds. */
export function densityAt(times: number[], time: number) {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (times[mid]! <= time - SPAN) low = mid + 1;
    else high = mid;
  }
  let sum = 0;
  for (let i = low; i < times.length && times[i]! < time + SPAN; i++) sum += 1 + Math.cos(Math.PI * (times[i]! - time) / SPAN);
  return sum / (2 * SPAN);
}

// A response cached before `notes` existed only has the counts: place them evenly inside their second.
function hitTimes(chart: ChartTimeline) {
  if (chart.notes) return chart.notes.map(ms => ms / 1000).sort((a, b) => a - b);
  return chart.bins.flatMap((count, second) => Array.from({ length: count }, (_, i) => second + (i + 0.5) / count));
}

export function chartDensity(chart: ChartTimeline) {
  const times = hitTimes(chart);
  const total = times.length;
  // 20 samples a second draw the curve; the readout asks densityAt for the exact time.
  const count = Math.min(3000, Math.max(1, Math.ceil(chart.duration * 20)));
  const step = chart.duration / count;
  const curve = Array.from({ length: count + 1 }, (_, i) => densityAt(times, i * step));
  return { times, total, average: total / chart.duration, peak: Math.max(...curve), curve, step };
}

export function chartClock(time: number) {
  return Math.floor(time / 60) + ":" + String(Math.floor(time % 60)).padStart(2, "0");
}

/** m:ss.mmm */
export function chartStamp(time: number) {
  const ms = Math.round(time * 1000);
  return Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0") + "." + String(ms % 1000).padStart(3, "0");
}
