import { requireAccountUser } from "~/server/utils/account";
import { getV2RandomRating } from "../../../services/account/v2RandomRating";
export default defineEventHandler(async (event) => {
  setHeader(event, "Cache-Control", "private, no-store");
  const user = await requireAccountUser(event);
  return getV2RandomRating(user.id);
});
