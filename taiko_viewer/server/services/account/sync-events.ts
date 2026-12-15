import { readBody, type H3Event } from "h3";
import { requireAccountUser } from "../../utils/account/auth";
import { trackBetaServer } from "../annual-beta/events";
import { currentScoreUpdatedAt } from "../taiko-domain/publication";

type Outcome = { published?: boolean; targetTaikoId?: string; log?: { taikoId: string; status: string } | null };

async function bestEffort<T>(task: () => Promise<T>) {
  try { return await task(); }
  catch { console.warn("[account-sync] telemetry unavailable"); }
}

export async function trackSync<T extends Outcome>(
  event: H3Event, operation: (event: H3Event, payload: Record<string, unknown>) => Promise<T>
) {
  const user = await requireAccountUser(event);
  const body = await readBody(event);
  if (body?.receiptOnly === true && event.path.split("?")[0] === "/api/account/sync")
    return operation(event, body);
  const start = Date.now();
  const track = (name: "data_sync_start" | "data_sync_success" | "data_sync_failure", meta = {}) =>
    bestEffort(() => trackBetaServer(event, user.id, name, meta));
  await track("data_sync_start");
  let result: T;
  try {
    result = await operation(event, body);
  } catch (error) {
    await track("data_sync_failure", { sync_duration_ms: Date.now() - start, reason: "sync_failed" });
    throw error;
  }
  // Use the committed operation's source even if the user has since switched profiles.
  const source = result.targetTaikoId ?? result.log?.taikoId;
  const updated = source && await bestEffort(() => currentScoreUpdatedAt(source));
  const status = result.published ? "success" : result.log?.status;
  await track(status === "success" ? "data_sync_success" : "data_sync_failure", {
    sync_duration_ms: Date.now() - start, data_updated_at: updated ?? undefined, reason: status
  });
  return result;
}
