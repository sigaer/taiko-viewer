import { readRecent, projectionFailure } from "~/server/services/home-projection/service";
import { setHeader } from "h3";
import { requireAccountUser } from "~/server/utils/account";
import { getRecentGrowth } from "~/server/services/growth-recent/service";

export default defineEventHandler(async event => {
  setHeader(event, "Cache-Control", "private, no-store");
  setHeader(event, "Vary", "Cookie");
  const user = await requireAccountUser(event);
  return await readRecent(user.id).catch(projectionFailure) ?? getRecentGrowth(user.id);
});
