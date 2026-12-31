import { viewerPreferences } from "~/server/internal/account/presentation";
import { getQuery, setHeader } from "h3";
import { requireAccountUser } from "~/server/utils/account";
import { getV2RandomB20Image } from "../../../services/account/v2RandomRating";

export default defineEventHandler(async event => {
  setHeader(event, "Cache-Control", "private, no-store");
  const user = await requireAccountUser(event);
  const { revision, dataset } = getQuery(event);
  const png = await getV2RandomB20Image(user.id, revision, dataset, viewerPreferences(event));
  setHeader(event, "Content-Type", "image/png");
  return png;
});
