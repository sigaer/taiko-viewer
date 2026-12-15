import { postgresMode } from "../../infrastructure/da2/connection.ts";
import { experimentRevision, publishedExperiment } from "../../infrastructure/da2/random-v2.ts";
import { createError } from "h3";
import { getSongCatalog } from "./songs";
import { getV2ConstantsRowsSnapshot, serializeV2Constants } from "./v2Constants";
import { readRandomV2Files, digest } from "./randomV2Files";
import { joinExperiment, type JoinedExperiment } from "./randomV2Catalog";

let published: { key: string; data: ReturnType<typeof publishedExperiment> } | undefined;
let cache: {
  version: string;
  rows: Awaited<ReturnType<typeof getV2ConstantsRowsSnapshot>>["rows"];
  songs: Awaited<ReturnType<typeof getSongCatalog>>;
  data: JoinedExperiment;
} | undefined;

async function loadPublishedExperiment() {
  const key = await experimentRevision();
  if (published?.key !== key) {
    const data = publishedExperiment().catch(error => {
      if (published?.data === data) published = undefined;
      throw error;
    });
    published = { key, data };
  }
  return published.data;
}

export async function getRandomV2Constants() {
  const pg = postgresMode();
  const dir = pg ? "" : process.env.TAIKO_RANDOM_V2_EXPERIMENT_DIR || (useRuntimeConfig() as {randomV2ExperimentDir?:string}).randomV2ExperimentDir || "";
  if (!pg && !dir)
    throw createError({ statusCode: 503, statusMessage: "Experiment disabled", data: { code: "disabled" } });
  try {
    const [experiment, snapshot, songs] = await Promise.all([
      pg ? loadPublishedExperiment() : readRandomV2Files(dir),
      getV2ConstantsRowsSnapshot(),
      getSongCatalog(),
    ]);
    const version = experiment.datasetVersion;
    if (cache?.version === version && cache.rows === snapshot.rows && cache.songs === songs) return cache.data;
    const baseline = digest(serializeV2Constants(snapshot).body);
    const data = joinExperiment(experiment, snapshot.rows, songs);
    data.catalogVersion = baseline;
    data.meta.datasetVersion = digest(version + baseline + JSON.stringify(songs));
    cache = {version, rows: snapshot.rows, songs, data};
    return data;
  } catch {
    throw createError({ statusCode: 503, statusMessage: "Experiment data unavailable", data: { code: "dataset_unavailable" } });
  }
}
