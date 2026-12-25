import { readOverview, projectionFailure } from "~/server/services/home-projection/service";
import { setHeader } from "h3";
import { requireAccountUser } from "~/server/utils/account";
import { getPlayerGrowthOverview } from "~/server/services/account/growth";

export default defineEventHandler(async (event) => {
  setHeader(event, "Cache-Control", "private, no-store");
  setHeader(event, "Vary", "Cookie");
  const user = await requireAccountUser(event);
  return await readOverview(user.id).catch(projectionFailure) ?? getPlayerGrowthOverview(user.id);
});
