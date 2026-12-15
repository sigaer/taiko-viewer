import { growthModel } from '../../infrastructure/da2/catalog.ts';

export async function getGrowthModelRevision() {
  return (await growthModel()).modelRevision;
}
