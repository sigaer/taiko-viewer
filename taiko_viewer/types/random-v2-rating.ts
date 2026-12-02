import type { V2ConstantsItem, V2ConstantsDifficulty } from "./content";
export const fields = [
  "subConstant1",
  "mainConstant",
  "subConstant2",
  "stamina",
  "handspeed",
  "burst",
  "complex",
  "rhythm",
] as const;
export type Field = (typeof fields)[number];
export type Constants = Pick<V2ConstantsItem, Field>;
export const modes = ["small", "large"] as const;
export type Simulation = (typeof modes)[number];
export type PlayMode = Simulation | "normal" | "unknown";
export const difficulties = ["hard", "oni", "edit"] as const;
export const chartKey = (id: number, difficulty: string) => `${id}:${difficulty}`;
export type Statistics = {
  mean: number;
  median: number;
  std: number;
  p10: number;
  p25: number;
  p75: number;
  p90: number;
  min: number;
  max: number;
  probability: number;
  ciLow: number;
  ciHigh: number;
};
export type RandomChart = {
  songId: number;
  difficulty: V2ConstantsDifficulty;
  title: string;
  totalNotes: number;
  tjaHash: string;
  course: string;
  branch: string;
  side: string;
  flags: string[];
  original: Constants;
  small: Record<Field, Statistics>;
  large: Record<Field, Statistics>;
};
export type RatingSummary = { rating: number; dimensions: number[]; charts: number };
export type RatedPlay = {
  songId: number;
  level: number;
  title: string;
  mode: PlayMode;
  inverted: boolean;
  scrollSpeed: number | null;
  score: number;
  accuracy: number;
  good: number;
  ok: number;
  bad: number;
  originalConstant: number;
  usedConstant: number;
  rating: number;
  dimensions: number[];
};
export type RandomRating = {
  datasetVersion: string;
  versionMatches: boolean;
  scoreRevision: string;
  algorithmProfile: string;
  inversionCount: number;
  modeCounts: Record<PlayMode, number>;
  exclusionCounts: Record<string, number>;
  fullOriginal: RatingSummary;
  sameSampleOriginal: RatingSummary;
  experimental: RatingSummary;
  top20: RatedPlay[];
  dimensions: number[];
  evidenceLimited: boolean;
};
