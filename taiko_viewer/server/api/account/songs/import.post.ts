import { readSessionTokenFromEvent } from "~/server/internal/account/shared";
import { getHeader, readBody } from "h3";
import { importAccountSongs, requireAccountUser } from "~/server/utils/account";

export default defineEventHandler(async (event) => {
  const user = await requireAccountUser(event);
  const body = await readBody(event);
  return importAccountSongs(user.id, body, readSessionTokenFromEvent(event), getHeader(event, "x-viewer-binding-id"));
});
