import { taikoAdminApiBase } from "../../infrastructure/taiko-api.ts";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { getContentRuntimePaths } from "~/server/services/content/runtime";

export const getAdminRuntimeConfig = () => {
  const runtimeConfig = useRuntimeConfig();
  return {
    taikoAdminApiBase: taikoAdminApiBase(runtimeConfig),
    viewerAccessLogPath: String(
      runtimeConfig.viewerAccessLogPath ||
        process.env.VIEWER_ACCESS_LOG_PATH ||
        "/www/wwwlogs/viewer.sakura-bot.cn.log"
    )
  };
};

export const getAdminManagedPaths = () => ({
  coverDir: resolve(getContentRuntimePaths().repoRoot, "assets", "cover")
});

export const ensureDir = async (dirPath: string) => {
  await mkdir(dirPath, { recursive: true });
};

export const writeFileAtomic = async (filePath: string, content: string | Buffer) => {
  await ensureDir(dirname(filePath));
  const tempPath = `${filePath}.tmp-${Date.now()}`;
  if (typeof content === "string") {
    await writeFile(tempPath, content, "utf-8");
  } else {
    await writeFile(tempPath, content);
  }
  await rename(tempPath, filePath);
};

const normalizeValue = (value: unknown): unknown => {
  if (value === undefined) return null;
  if (value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map((item) => normalizeValue(item));
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, normalizeValue(item)])
    );
  }
  return value;
};

export const safeJsonStringify = (value: unknown) => JSON.stringify(normalizeValue(value), null, 2);
