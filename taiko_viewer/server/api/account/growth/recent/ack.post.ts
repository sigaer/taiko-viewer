import { projectedHome, projectionFailure } from "~/server/services/home-projection/service";
import { readBody, setHeader } from "h3";
import { requireAccountUser } from "~/server/utils/account";
import { acknowledgeRecentGrowth } from "~/server/services/growth-recent/service";

export default defineEventHandler(async event => {
  setHeader(event, "Cache-Control", "private, no-store");
  setHeader(event, "Vary", "Cookie");
  const user = await requireAccountUser(event);
  return acknowledgeRecentGrowth(user.id, await readBody(event), async profile => {
    const home = await projectedHome(user.id, "check").catch(projectionFailure);
    if (home?.summary.overview.profileId === profile) return home.summary.recent.current;
  });
});
