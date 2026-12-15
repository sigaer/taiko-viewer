import { getQuery, getRouterParam } from "h3";
import { getArchiveEvents } from "~/server/services/account/annual-summary/archive";
import { requireTaikoAdminSession } from "~/server/utils/admin/auth";

export default defineEventHandler(async (event) => {
  await requireTaikoAdminSession(event);
  return getArchiveEvents(String(getRouterParam(event, "summaryId") || ""), getQuery(event));
});
