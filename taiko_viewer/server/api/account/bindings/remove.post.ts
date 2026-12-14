import { removeVerified } from "~/server/infrastructure/da2/binding-write";
import { postgresMode } from "~/server/infrastructure/da2/connection";
import { readBody } from "h3";
import { removeBinding, requireAccountUser } from "~/server/utils/account";

export default defineEventHandler(async (event) => {
  const user = await requireAccountUser(event);
  const body = await readBody(event);
  if (postgresMode()) return removeVerified(user.id, body);
  return removeBinding(user.id, body?.bindingId, body?.force);
});
