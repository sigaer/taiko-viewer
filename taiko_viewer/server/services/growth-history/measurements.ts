import type {PlayerDb} from '../goals/store.ts';
import {coverage,points,insertPoint} from '../../infrastructure/da2/measurements.ts';
import type { GrowthMeasurement, GrowthMeasurementDimensions, PlayerGrowthState } from "~/types/player-growth";
import type { PlayerRatingDimension } from "~/types/recommendation-intelligence";
import { GROWTH_ALGORITHM_VERSION, GROWTH_MEASUREMENT_VERSION } from "./constants.ts";
import { GROWTH_DIMENSION_ORDER } from "../../../utils/playerGrowth.ts";

const finite = (value: unknown): number | null => value === null || value === undefined || value === "" || typeof value === "boolean" ? null : Number.isFinite(Number(value)) ? Number(value) : null;

export const measurementFocus = (state: PlayerGrowthState): GrowthMeasurement["focus"] => {
  if (state.dataSufficiency === "insufficient") return "insufficient-data";
  if (state.dataSufficiency === "limited") return "limited";
  if (!state.priorityDimension || state.tiedDimensions.length === GROWTH_DIMENSION_ORDER.length) return "balanced";
  return state.priorityDimension;
};

export const measurementDimensions = (state: PlayerGrowthState, rawDimensions: PlayerRatingDimension[] = state.skills): GrowthMeasurementDimensions => Object.fromEntries(
  GROWTH_DIMENSION_ORDER.map(key => [key, finite(rawDimensions.find(item => item.key === key)?.value)])
) as GrowthMeasurementDimensions;

export async function upsertGrowthMeasurement(db: PlayerDb, input: {
  userId: number;
  bindingId: number;
  scoreRevision: string;
  capturedAt: string;
  modelRevision: string;
  playerState: PlayerGrowthState;
  rawDimensions?: PlayerRatingDimension[];
}) {
  const dimensions = measurementDimensions(input.playerState, input.rawDimensions);
  return insertPoint(input.userId,input.bindingId,{
    scoreRevision:input.scoreRevision,measurementVersion:GROWTH_MEASUREMENT_VERSION,
    algorithmVersion:GROWTH_ALGORITHM_VERSION,modelRevision:input.modelRevision,
    rating:finite(input.playerState.overallRating),dimensions,focus:measurementFocus(input.playerState),
    sampleCount:Math.max(0,Math.floor(Number(input.playerState.sampleCount)||0)),
    availabilityState:input.playerState.dataSufficiency,capturedAt:input.capturedAt
  });
}

export async function readGrowthMeasurements(db: PlayerDb, userId: number, bindingId: number, fromUtc: string, toExclusiveUtc: string): Promise<GrowthMeasurement[]> {
  return points(userId,bindingId,fromUtc,toExclusiveUtc,false);
}

// Passport's shared corpus needs one representative per Shanghai day. Sample
// in SQL so a busy account does not materialize every measurement in Node.
// The existing History reader and its public contract remain unchanged.
export async function readDailyGrowthMeasurements(db: PlayerDb, userId: number, bindingId: number, fromUtc: string, toExclusiveUtc: string): Promise<GrowthMeasurement[]> {
  return points(userId,bindingId,fromUtc,toExclusiveUtc,true);
}

export async function readGrowthMeasurementCoverage(db: PlayerDb, userId: number, bindingId: number) {
  return coverage(userId,bindingId);
}
