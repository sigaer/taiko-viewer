import { taikoAdminApiBase } from "../../infrastructure/taiko-api.ts";

export const CONTENT_CANONICAL_BASE_URL = "https://viewer.sakura-bot.cn";
export const CONTENT_STATIC_BASE_URL = "https://static.sakura-bot.cn";
const GUIDE_CACHE_TTL_MS = 5 * 60 * 1000;

export const getGuideCacheTtlMs = () => GUIDE_CACHE_TTL_MS;

export const getContentRuntimePaths = () => ({
  repoRoot: '/run/taiko-public',
  guideApiBase: taikoAdminApiBase(useRuntimeConfig()) + '/taiko'
});

export const buildCanonicalUrl = (path: string) => {
  const normalized = `/${String(path || "/")
    .replace(/^https?:\/\/[^/]+/i, "")
    .replace(/^\/+/, "")
    .replace(/\?.*$/, "")
    .replace(/#.*$/, "")}`;
  return `${CONTENT_CANONICAL_BASE_URL}${normalized === "//" ? "/" : normalized}`;
};

export const buildStaticCoverAssetUrl = (songId: number) =>
  `${CONTENT_STATIC_BASE_URL}/cover/${songId}.png`;

export const buildStaticCoverThumbnailUrl = (songId: number, size: 200 | 400 = 400) =>
  `${CONTENT_STATIC_BASE_URL}/cover/thumb/${size}/${songId}.webp`;
