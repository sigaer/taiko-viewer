import type {PlayerDb} from '../goals/store.ts';
import {completedGoals} from '../../infrastructure/da2/player.ts';
import type { GrowthFact } from "~/types/player-growth";
import { projectGoalFact } from "~/utils/growthHistory";

export async function loadGoalFacts(db: PlayerDb, userId: number, bindingId: number, fromUtc: string, toExclusiveUtc: string): Promise<GrowthFact[]> {
  const goals=await completedGoals(userId,bindingId,fromUtc,toExclusiveUtc);
  return goals.map(goal=>projectGoalFact(userId,bindingId,goal)).filter((fact):fact is GrowthFact=>Boolean(fact));
}
