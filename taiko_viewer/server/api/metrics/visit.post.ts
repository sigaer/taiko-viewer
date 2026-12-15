import {recordViewerVisit} from "../../infrastructure/da2/activity.ts";
import { defineEventHandler, getHeader, readRawBody, setResponseStatus } from "h3";
import { setPrivateNoStore } from "~/server/utils/cache-policy";
import { readSessionTokenFromEvent } from "~/server/internal/account/shared";
import { TRAFFIC_SOURCE } from "~/server/utils/admin/traffic-rules";
import { isCountableUserAgent, isSameOriginVisit, isVisitorDeviceId, visitClientIp } from "~/server/services/user-activity/visit-rules";
import { createMemoryRateLimiter } from "~/server/utils/rate-limit";

// Invalid requests are ignored with 204. Qualified requests are acknowledged
// only after recording succeeds, so the client can retry transient failures.
const admitIp = createMemoryRateLimiter({ windowMs: 60_000, limit: 60, maxBuckets: 5000, message: "Too many requests" });
let pendingVisits = 0;
const MAX_PENDING_VISITS = 16;

export default defineEventHandler(async (event) => {
  setPrivateNoStore(event);
  setResponseStatus(event, 204);
  let admitted = false;
  try {
    if (
      !isSameOriginVisit({
        secFetchSite: getHeader(event, "sec-fetch-site"),
        origin: getHeader(event, "origin"),
        host: getHeader(event, "x-forwarded-host") || getHeader(event, "host")
      })
    ) return null;
    if (!isCountableUserAgent(getHeader(event, "user-agent"))) return null;
    const ip = visitClientIp(event.node.req.socket.remoteAddress, getHeader(event, "x-real-ip"));
    try { admitIp(event, ip); }
    catch { setResponseStatus(event, 429); return null; }
    if (pendingVisits >= MAX_PENDING_VISITS) { setResponseStatus(event, 503); return null; }
    pendingVisits++;
    admitted = true;
    const contentLength = getHeader(event, "content-length");
    if (contentLength && Number(contentLength) > 256) return null;
    const raw = await readRawBody(event, "utf8");
    if (!raw || raw.length > 256) return null;
    let deviceId: unknown;
    try {
      deviceId = (JSON.parse(raw) as { d?: unknown })?.d;
    } catch {
      return null;
    }
    if (!isVisitorDeviceId(deviceId)) return null;
    const token = readSessionTokenFromEvent(event);
    await recordViewerVisit(deviceId, ip, token, TRAFFIC_SOURCE);
    return null;
  } catch {
    setResponseStatus(event, 503);
  } finally {
    if (admitted) pendingVisits--;
  }
  return null;
});
