import { viewerPreferences } from "~/server/internal/account/presentation";
import { readSummary, projectionFailure } from "~/server/services/home-projection/service";
import { setHeader } from "h3";
import { requireAccountUser } from "~/server/utils/account";
import { getHomeSummary } from "~/server/services/account/home-summary";

export default defineEventHandler(async event => {
  setHeader(event, "Cache-Control", "private, no-store");
  setHeader(event, "Vary", "Cookie");
  const user = await requireAccountUser(event);
  return await readSummary(user.id, viewerPreferences(event)).catch(projectionFailure) ?? getHomeSummary(user.id);
});
