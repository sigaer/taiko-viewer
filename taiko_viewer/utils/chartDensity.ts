import type { ChartTimeline } from "../types/chartTimeline";

export function chartDensity(chart: ChartTimeline) {
  const bins = chart.bins;
  const total = bins.reduce((sum, value) => sum + value, 0);
  return { bins, total, average: total / chart.duration, peak: Math.max(...bins) };
}

export function chartClock(time: number) {
  return Math.floor(time / 60) + ":" + String(Math.floor(time % 60)).padStart(2, "0");
}
