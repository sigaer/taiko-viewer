// Seconds from the first measure, independent of the audio file's OFFSET.
export type ChartNote = [time: number, type: number, end?: number];
export type ChartTimeline = {
  duration: number;
  notes: ChartNote[];
  measures: number[];
  gogo: [start: number, end: number][];
  branched: boolean;
};
