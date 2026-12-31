import { viewerPreferences } from "~/server/internal/account/presentation";
import { getQuery, setHeader } from "h3";
import { requireAccountUser } from "~/server/utils/account";
import { getProgressImageBuffer } from "~/server/services/account/progress";

export default defineEventHandler(async (event) => {
  const user = await requireAccountUser(event);
  const query = getQuery(event);
  const buffer = await getProgressImageBuffer(user.id, {
    kind: String(query.kind || ""),
    version: String(query.version || ""),
    grade: String(query.grade || ""),
    constant: String(query.constant || ""),
    mode: String(query.mode || ""),
    star: Number(query.star),
    name: String(query.name || ""),
    page: query.page === undefined ? undefined : Number(query.page)
  }, viewerPreferences(event));
  setHeader(event, "Content-Type", "image/jpeg");
  setHeader(event, "Cache-Control", "no-store");
  setHeader(event, "Content-Disposition", "inline; filename=taiko-progress.jpg");
  return buffer;
});
