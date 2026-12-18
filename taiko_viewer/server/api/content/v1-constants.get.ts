import { getV1ConstantsPayload } from "~/server/services/content/v1Constants";

export default defineEventHandler(async (event) => {
  setHeader(event, "Cache-Control", "public, max-age=300, s-maxage=300, stale-while-revalidate=3600");
  return getV1ConstantsPayload(getQuery(event));
});
