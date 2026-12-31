import { chartCollection } from "../../services/content/regionCharts";
import { isArcadeRegion } from "../../../utils/arcadeRegion.ts";
import { getRandomV2Constants } from "../../services/content/randomV2Constants";
import { queryExperiment } from "../../services/content/randomV2Catalog";
import { getSongAliasIndex } from "../../services/content/songAliases";
import { getSongCatalog } from "../../services/content/songs";
import { matchSongs } from "../../services/content/songSearch";
export default defineEventHandler(async (event) => {
  setHeader(event, "Cache-Control", "no-store");
  const query = getQuery(event),
    db = await getRandomV2Constants();
  const keyword = String(query.keyword || "").trim();
  const selected = isArcadeRegion(query.region);
  const songs = selected || keyword || query.lang === "ja" ? await getSongCatalog() : null;
  const matches = keyword && songs ? matchSongs(songs, keyword, await getSongAliasIndex()) : null;
  return queryExperiment(
    db,
    query,
    matches ? new Set(matches.map((item) => Number(item.song.id))) : undefined,
    songs ? { selected, charts: chartCollection(songs, query.region) } : undefined,
  );
});
