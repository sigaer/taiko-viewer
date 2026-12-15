import { createError } from "h3";
import { readFile } from "node:fs/promises";
import { BILIBILI_USER_AGENT } from "./constants";
import { getBilibiliCookieHeader } from "./cookies";
import { bilibiliFetch } from "./fetch";

type NavResponse = {
  code?: number;
  data?: {
    mid?: number;
    uname?: string;
  };
};

let cachedSessData = "";
let cachedLoginMid = 0;
let sessionExpiresAt = 0;
const SESSION_TTL_MS = 10 * 60 * 1000;

export const readBilibiliSession = async () => {
  const config = useRuntimeConfig();
  const cookie = String(config.bilibiliCookie || process.env.BILIBILI_COOKIE || "").trim();
  if (cookie) return { cookie, sessData: "", authenticated: /(?:^|;\s*)SESSDATA=[^;\s]+/.test(cookie) };

  let sessData = String(config.bilibiliSessData || process.env.BILIBILI_SESSDATA || "").trim();
  const path = String(config.bilibiliSessDataFile || process.env.BILIBILI_SESSDATA_FILE || "").trim();
  if (!sessData && path) {
    sessData = (await readFile(path, "utf8").catch(() => "")).trim();
    if (!sessData) throw createError({ statusCode: 503, statusMessage: "Bilibili session unavailable" });
  }
  return { cookie, sessData, authenticated: Boolean(sessData) };
};

const resolveLoginMid = async (sessData: string, cookieString: string) => {
  const runtimeConfig = useRuntimeConfig();
  const configuredMid = Number(runtimeConfig.bilibiliLoginMid || process.env.BILIBILI_LOGIN_MID || 0);
  if (configuredMid > 0) {
    return configuredMid;
  }

  if (cachedSessData === sessData && cachedLoginMid > 0 && Date.now() < sessionExpiresAt) {
    return cachedLoginMid;
  }

  const cookieParts = [cookieString];
  if (sessData) {
    cookieParts.unshift(`SESSDATA=${sessData}`);
  }

  const response = await bilibiliFetch("https://api.bilibili.com/x/web-interface/nav", {
    headers: {
      "User-Agent": BILIBILI_USER_AGENT,
      Cookie: cookieParts.filter(Boolean).join("; ")
    }
  });

  if (!response.ok) {
    return 0;
  }

  const nav = (await response.json()) as NavResponse;
  const mid = Number(nav.data?.mid || 0);
  if (nav.code === 0 && mid > 0) {
    cachedSessData = sessData;
    cachedLoginMid = mid;
    sessionExpiresAt = Date.now() + SESSION_TTL_MS;
    return mid;
  }

  return 0;
};

export const getBilibiliAuthCookieHeader = async ({ cookie, sessData }: Awaited<ReturnType<typeof readBilibiliSession>>) => {
  if (cookie) return cookie;
  const guestCookie = await getBilibiliCookieHeader();
  if (!sessData) {
    return guestCookie;
  }

  const loginMid = await resolveLoginMid(sessData, guestCookie);
  const authParts = [`SESSDATA=${sessData}`];
  if (loginMid > 0) {
    authParts.push(`DedeUserID=${loginMid}`);
  }
  if (guestCookie) {
    authParts.push(guestCookie);
  }

  return authParts.join("; ");
};
