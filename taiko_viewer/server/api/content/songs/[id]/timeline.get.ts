import { readFile, stat } from "node:fs/promises";
import { getQuery, setHeader } from "h3";
import { chartTimeline } from "~/server/services/content/chartTimeline";
import { resolveSongTjaPath } from "~/server/services/content/songTjaBundle";
import { resolveCatalogSongId } from "~/server/services/content/songs";

export default defineEventHandler(async event => {
  const id = Number(event.context.params?.id);
  const { difficulty = "4", side = "single", layout } = getQuery(event);
  if (!Number.isSafeInteger(id) || id <= 0 || typeof difficulty !== "string" || !/^[1-5]$/.test(difficulty)
    || typeof side !== "string" || !["single", "p1", "p2"].includes(side)) {
    throw createError({ statusCode: 400, statusMessage: "Invalid chart selection" });
  }
  const path = await resolveSongTjaPath(await resolveCatalogSongId(id));
  if (!path || (await stat(path)).size > 2 * 1024 * 1024) return { timeline: null };
  const bytes = await readFile(path);
  setHeader(event, "Cache-Control", "public, max-age=300");
  if (layout === "source") {
    setHeader(event, "Content-Type", "application/octet-stream");
    setHeader(event, "X-Content-Type-Options", "nosniff");
    return bytes;
  }
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { text = new TextDecoder("shift_jis").decode(bytes); }
  const timeline = chartTimeline(text, Number(difficulty), side);
  return { timeline };
});
