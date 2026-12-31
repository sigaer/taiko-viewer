import { arcadeRegion, isArcadeRegion } from "~/utils/arcadeRegion";
import { getSerializedSongCatalog, getSongCatalogPagePayload, getSongCatalogPayload } from "~/server/services/content";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const region = arcadeRegion(query.region);
  const shelfStatusRaw = query.shelfStatus;
  const shelfStatus =
    shelfStatusRaw === undefined || shelfStatusRaw === null || shelfStatusRaw === ""
      ? undefined
      : Number(shelfStatusRaw);

  if (query.page !== undefined || query.pageSize !== undefined || query.view === "list") {
    setHeader(event, "Cache-Control", "public, max-age=60, stale-while-revalidate=300");
    return getSongCatalogPagePayload({
      region,
      shelfStatus: shelfStatus !== undefined && Number.isFinite(shelfStatus) ? shelfStatus : undefined,
      keyword: String(query.keyword || ""),
      page: Number(query.page || 1),
      pageSize: Number(query.pageSize || 24),
      sort: query.sort === "open-day-desc" ? "open-day-desc" : "catalog"
    });
  }

  const { body, etag } = await getSerializedSongCatalog();
  const filtered = shelfStatus !== undefined && Number.isFinite(shelfStatus);
  // Filtered lists are derived from the same revision, so they share its tag plus the filter.
  const project = filtered || isArcadeRegion(query.region);
  const tag = project ? etag.replace(/"$/, `-${region}-${filtered ? shelfStatus : "all"}"`) : etag;
  if (handleCacheHeaders(event, { etag: tag, maxAge: 60 })) return;
  if (project) return getSongCatalogPayload(filtered ? shelfStatus : undefined, region);
  setHeader(event, "Content-Type", "application/json");
  return body;
});
