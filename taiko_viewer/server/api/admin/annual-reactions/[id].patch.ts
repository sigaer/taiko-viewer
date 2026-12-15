import { createError, getRouterParam, readBody } from "h3";
import { requireTaikoAdminSession } from "~/server/utils/admin/auth";
import { archive } from "~/server/infrastructure/da2/annual-archive";
import { recordAdminAction } from "~/server/utils/admin/audit";
import { setPrivateNoStore } from "~/server/utils/cache-policy";

export default defineEventHandler(async (event) => {
  setPrivateNoStore(event);
  const session = await requireTaikoAdminSession(event);
  const body = await readBody(event);
  if (!body || !["published", "hidden"].includes(body.status)) {
    throw createError({ statusCode: 400, statusMessage: "感想状态无效" });
  }
  const changed = await archive.moderate(String(session.user.id), String(getRouterParam(event, "id") || ""), body.status);
  if (!changed) throw createError({ statusCode: 404, statusMessage: "感想不存在" });
  await recordAdminAction({
    actorType: "admin", actorId: String(session.user.id), actorName: session.user.username,
    source: "annual-poster", targetType: "annual-reaction",
    targetKey: String(getRouterParam(event, "id")), action: "update",
    after: { status: body.status }
  });
  return { status: body.status };
});
