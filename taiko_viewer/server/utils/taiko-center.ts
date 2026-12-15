import { wahlapRanking } from '../infrastructure/da2/account-channel.ts';
import { transaction } from '../infrastructure/da2/connection.ts';
import { createError } from "h3";
import { fetchBindPlayerProfile } from "~/server/internal/account/shared";

export const proxyTaikoWahlapPlayer = async (taikoIdInput: unknown) => fetchBindPlayerProfile(taikoIdInput);

export const proxyTaikoWahlapRanking = async (
  songIdInput: unknown,
  diffInput: unknown,
  provinceIdInput: unknown
) => {
  const songId = String(songIdInput || "").trim();
  const diff = String(diffInput || "").trim();
  const provinceId = String(provinceIdInput || "").trim();
  if (!songId || !diff) {
    throw createError({ statusCode: 400, statusMessage: "缺少歌曲或难度参数" });
  }
  const suffix = provinceId ? `/${provinceId}` : "";
  const path = `/api/ranking/${songId}/${diff}${suffix}`;
  return wahlapRanking(path);
};

export const proxyTaikoArcadeSnapshot = async () => {
  return transaction('catalog', async (sql, run) => {
    const [row] = await sql`SELECT attributes FROM catalog.item WHERE run_id=${run}
      AND name='arcade_map-v1' AND ordinal=0`;
    const snapshot = row?.attributes;
    if (!Array.isArray(snapshot?.citySnapshots) || !('taklistSnapshot' in snapshot))
      throw createError({statusCode:503, statusMessage:'Arcade snapshot unavailable'});
    return {schemaVersion:1, generatedAt:new Date().toISOString(),
      citySnapshots:snapshot.citySnapshots, taklistSnapshot:snapshot.taklistSnapshot};
  });
};
