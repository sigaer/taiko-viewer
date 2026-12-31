import { viewerPreferences } from "~/server/internal/account/presentation";
import { getQuery, setHeader } from "h3";
import { getMyDonImageBuffer, requireAccountUser } from "~/server/utils/account";

export default defineEventHandler(async (event) => {
  const user = await requireAccountUser(event);
  const { binding, lang } = getQuery(event);
  const view = viewerPreferences(event);
  // A plain <img> cannot supply the per-page locale header.
  if (lang === "ja" || lang === "zh") view.locale = lang;
  const buffer = await getMyDonImageBuffer(user.id, binding, view);
  setHeader(event, "Content-Type", "image/png");
  setHeader(event, "Cache-Control", "no-store");
  return buffer;
});
