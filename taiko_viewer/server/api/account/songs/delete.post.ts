import { readSessionTokenFromEvent } from "~/server/internal/account/shared";
import { getHeader, readBody } from "h3";
import { deleteManualScore, requireAccountUser } from "~/server/utils/account";

export default defineEventHandler(async (event) => {
  const user = await requireAccountUser(event);
  const body = await readBody(event);
  return deleteManualScore(
    { kind: "viewer", userId: user.id, credential: readSessionTokenFromEvent(event) },
    body?.taikoId,
    body?.songNo,
    body?.level,
    body?.confirmed,
    { bindingId: getHeader(event, "x-viewer-binding-id") }
  );
});
