import type { ChartTimeline } from "../types/chartTimeline";

export function chartDensity(chart: ChartTimeline) {
  const bins = Array<number>(Math.ceil(chart.duration)).fill(0);
  let total = 0;
  for (const [time, type] of chart.notes) {
    // Each normal or big hit adds one combo. Rolls and balloons are preview only.
    if (type > 4) continue;
    const index = Math.min(Math.floor(time), bins.length - 1);
    bins[index]!++;
    total++;
  }
  return { bins, total, average: total / chart.duration, peak: Math.max(...bins) };
}

export function chartClock(time: number) {
  return Math.floor(time / 60) + ":" + String(Math.floor(time % 60)).padStart(2, "0");
}
