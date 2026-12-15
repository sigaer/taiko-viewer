import { getRouterParam } from "h3";
import { archive } from "~/server/infrastructure/da2/annual-archive";
import { requireAccountAnnualSummaryUser } from "~/server/services/account/annual-summary/access";

export default defineEventHandler(async (event) => {
  const user = await requireAccountAnnualSummaryUser(event);
  return archive.revoke(user.id, String(getRouterParam(event, "shareId") || ""));
});
