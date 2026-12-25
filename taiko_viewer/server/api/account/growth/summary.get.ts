import { setHeader } from "h3";
import { requireAccountUser } from "~/server/utils/account";
import { getHomeSummary } from "~/server/services/account/home-summary";

export default defineEventHandler(async event => {
  setHeader(event, "Cache-Control", "private, no-store");
  setHeader(event, "Vary", "Cookie");
  const user = await requireAccountUser(event);
  return getHomeSummary(user.id);
});
