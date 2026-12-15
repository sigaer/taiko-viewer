import { readSessionTokenFromEvent } from "~/server/internal/account/shared";
import { getHeader, readBody } from "h3";
import { requireAccountUser, updateAccountSong } from "~/server/utils/account";

export default defineEventHandler(async (event) => {
  const user = await requireAccountUser(event);
  const body = await readBody(event);
  const item = await updateAccountSong(user.id, {
    songNo: body?.songNo,
    level: body?.level,
    values: body?.values || {}
  }, readSessionTokenFromEvent(event), getHeader(event, "x-viewer-binding-id"));
  return { ok: true, item };
});
