import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createError } from "h3";
import { getContentRuntimePaths } from "./runtime";
import { getSongCatalog } from "./songs";
import { getV2ConstantsRowsSnapshot, serializeV2Constants } from "./v2Constants";
import { readRandomV2Files, fileRevision, digest } from "./randomV2Files";
import { joinExperiment, type JoinedExperiment } from "./randomV2Catalog";
import type { V2ConstantsItem } from "../../../types/content";

let cache: { files: string; rows: V2ConstantsItem[]; data: Promise<JoinedExperiment> } | undefined;
export async function getRandomV2Constants() {
  const dir = process.env.TAIKO_RANDOM_V2_EXPERIMENT_DIR || useRuntimeConfig().randomV2ExperimentDir;
  if (!dir)
    throw createError({ statusCode: 503, statusMessage: "Experiment disabled", data: { code: "disabled" } });
  try {
    const { repoRoot, songDataPath } = getContentRuntimePaths();
    const paths = [
      songDataPath,
      join(repoRoot, "songs/catalog_constants.json"),
      join(repoRoot, "songs/song_id2tjapath.json"),
    ];
    const [experiment, version, snapshot, songs] = await Promise.all([
      readRandomV2Files(dir),
      fileRevision(paths),
      getV2ConstantsRowsSnapshot(),
      getSongCatalog(),
    ]);
    const files = experiment.datasetVersion + version;
    if (cache?.files !== files || cache.rows !== snapshot.rows) {
      const data = (async () => {
        const hashes = await Promise.all(paths.map(async (p) => digest(await readFile(p))));
        const keys = ["song_data.json", "catalog_constants.json", "song_id2tjapath.json"];
        const baseline = digest(serializeV2Constants(snapshot).body);
        const matches =
          baseline === experiment.inputs["production_api_constants_id_v2.csv"] &&
          keys.every((k, i) => hashes[i] === experiment.inputs[k]);
        if ((await fileRevision(paths)) !== version) throw new Error("catalog_changed");
        const joined = joinExperiment(experiment, snapshot.rows, songs, matches);
        joined.catalogVersion = baseline;
        joined.meta.datasetVersion = digest([experiment.datasetVersion, baseline, ...hashes].join(":"));
        return joined;
      })();
      cache = { files, rows: snapshot.rows, data };
    }
    return await cache.data;
  } catch {
    throw createError({
      statusCode: 503,
      statusMessage: "Experiment data unavailable",
      data: { code: "dataset_unavailable" },
    });
  }
}
