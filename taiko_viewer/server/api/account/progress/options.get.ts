import { viewerPreferences } from "~/server/internal/account/presentation";
import { requireAccountUser } from "~/server/utils/account";
import { getPlayerProgressOptions } from "~/server/services/account/progress";

export default defineEventHandler(async (event) => {
  const user = await requireAccountUser(event);
  return getPlayerProgressOptions(user.id, viewerPreferences(event));
});
