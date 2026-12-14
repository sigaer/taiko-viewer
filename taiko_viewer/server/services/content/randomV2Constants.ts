import { postgresMode } from "../../infrastructure/da2/connection.ts";
import { publishedExperiment } from "../../infrastructure/da2/random-v2.ts";
import { createError } from "h3";
import { getSongCatalog } from "./songs";
import { getV2ConstantsRowsSnapshot, serializeV2Constants } from "./v2Constants";
import { readRandomV2Files, digest } from "./randomV2Files";
import { joinExperiment, type JoinedExperiment } from "./randomV2Catalog";

let published: ReturnType<typeof publishedExperiment> | undefined;
let cache: { key: string; data: JoinedExperiment } | undefined;

export async function getRandomV2Constants() {
  const pg = postgresMode();
  const dir = pg ? "" : process.env.TAIKO_RANDOM_V2_EXPERIMENT_DIR || (useRuntimeConfig() as {randomV2ExperimentDir?:string}).randomV2ExperimentDir || "";
  if (!pg && !dir)
    throw createError({ statusCode: 503, statusMessage: "Experiment disabled", data: { code: "disabled" } });
  try {
    // The PG release is immutable for this process. Revisions invalidate response caches only.
    const [experiment, snapshot, songs] = await Promise.all([
      pg ? (published ??= publishedExperiment().catch(error => { published=undefined; throw error; })) : readRandomV2Files(dir),
      getV2ConstantsRowsSnapshot(),
      getSongCatalog(),
    ]);
    const baseline = digest(serializeV2Constants(snapshot).body);
    const key = digest(experiment.datasetVersion + baseline + JSON.stringify(songs));
    if (cache?.key !== key) {
      const data = joinExperiment(experiment, snapshot.rows, songs);
      data.catalogVersion = baseline;
      data.meta.datasetVersion = key;
      cache = {key, data};
    }
    return cache.data;
  } catch {
    throw createError({ statusCode: 503, statusMessage: "Experiment data unavailable", data: { code: "dataset_unavailable" } });
  }
}
