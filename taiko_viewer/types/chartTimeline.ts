// Seconds from the first measure, independent of the audio file's OFFSET.
export type ChartTimeline = {
  duration: number;
  bins: number[];
  beatMap: [time: number, beat: number][];
  gogo: [start: number, end: number][];
  branched: boolean;
};
