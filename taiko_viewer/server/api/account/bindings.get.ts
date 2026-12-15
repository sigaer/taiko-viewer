import { getQuery } from "h3";
import { getProfileResponse, listBindings, requireAccountUser } from "~/server/utils/account";

export default defineEventHandler(async (event) => {
  if (getQuery(event).summary === "1") {
    const user = await requireAccountUser(event);
    const bindings = await listBindings(user.id);
    return { bindings, currentBinding: bindings.find(binding => binding.isCurrent) ?? null };
  }
  const profile = await getProfileResponse(event);
  return {
    bindings: profile.bindings,
    currentBinding: profile.currentBinding,
    pendingBinding: profile.pendingBinding
  };
});
