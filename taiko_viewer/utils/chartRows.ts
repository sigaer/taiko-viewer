import type { ChartTimeline } from "../types/chartTimeline";

type BeatMap = ChartTimeline["beatMap"];
export type ChartRow = { top: number; height: number; width: number; from: number; to: number };

// The catalog renderer uses 48 px/beat, 24 px margins and 18 px of measure
// annotations. Detect actual line breaks, header offsets and extra branch lanes
// from the original image instead of duplicating the renderer's wrapping rules.
const margin = 24;
const beatWidth = 48;

export function locateRows(tops: number[], widths: number[], height: number, beats: number): ChartRow[] {
  let from = 0;
  const rows: ChartRow[] = [];
  for (const [i, top] of tops.entries()) {
    const width = widths[i]!;
    const laneHeight = (tops[i + 1] ?? height + 32) - top - 32;
    if (!(width > 2 * margin) || ![32, 56, 80].includes(laneHeight)) return [];
    const to = from + (width - 2 * margin) / beatWidth;
    rows.push({ top: top - 18, height: laneHeight + 18, width, from, to });
    from = to;
  }
  // Older sheets include extra empty measures at the end. Keep their native
  // beat spacing rather than stretching the chart to fill those measures.
  return from >= beats - rows.length / (2 * beatWidth) ? rows : [];
}

export function readChartRows(image: HTMLImageElement, map: BeatMap): ChartRow[] {
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height || !map?.length) return [];
  const scratch = document.createElement("canvas");
  try {
    // Read one column for row tops and just one scan line per row for widths.
    scratch.width = 1;
    scratch.height = height;
    const ctx = scratch.getContext("2d", { willReadFrequently: true });
    if (!ctx) return [];
    ctx.drawImage(image, 2, 0, 1, height, 0, 0, 1, height);
    const column = ctx.getImageData(0, 0, 1, height).data;
    const tops = [];
    for (let y = 18; y <= height - 32; y++) {
      const i = y * 4;
      if (column[i] === 0 && column[i + 4] === 0 && column[i + 8] === 255) tops.push(y);
    }
    if (!tops.length) return [];
    scratch.width = width;
    scratch.height = tops.length;
    tops.forEach((y, i) => ctx.drawImage(image, 0, y, width, 1, 0, i, width, 1));
    const lines = ctx.getImageData(0, 0, width, tops.length).data;
    const widths = tops.map((_, i) => {
      let x = width;
      while (x && lines[(i * width + x - 1) * 4] === 204) x--;
      return x;
    });
    return locateRows(tops, widths, height, map[map.length - 1]![1]);
  } catch {
    // The timeline and readout remain usable when the canvas cannot be read.
    return [];
  } finally {
    scratch.width = scratch.height = 0;
  }
}

export function chartBeat(map: BeatMap, time: number) {
  let lo = 0;
  let hi = map.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (map[mid]![0] <= time) lo = mid;
    else hi = mid;
  }
  const [start, a] = map[lo]!;
  const [end, b] = map[hi]!;
  return end > start ? a + (b - a) * (time - start) / (end - start) : b;
}

export function chartCrop(rows: ChartRow[], beat: number, width: number) {
  const row = rows.find(r => beat < r.to - 1e-7) ?? rows.at(-1);
  if (!row) return null;
  const x = Math.round(margin + (beat - row.from) * beatWidth);
  const size = Math.min(row.width, Math.round(width / 1.25));
  const left = Math.max(0, Math.min(row.width - size, x - Math.round(size / 2)));
  return { left, top: row.top, width: size, height: row.height, cursor: x - left };
}
