import { getSongCatalog, getTitlesPageContent } from "~/server/services/content";
import { japaneseConditions, referenceTitles } from "~/server/services/content/titleConditions";
import { titleData } from "~/server/infrastructure/da2/publication-catalog";
import { resolveViewerLocale } from "~/server/utils/locale";

export default defineEventHandler(async (event) => {
  setResponseHeader(event, "cache-control", "no-store");
  const locale = resolveViewerLocale(event);
  const catalog = getQuery(event).catalog;
  if (catalog === "hiroba") {
    const [table, songs] = await Promise.all([titleData("title_wikitable"), getSongCatalog()]);
    const result = referenceTitles(table, songs, locale);
    if (!result.total) throw createError({ statusCode: 503, statusMessage: "称号目录暂不可用" });
    return result;
  }
  if (catalog && catalog !== "cn") throw createError({ statusCode: 400, statusMessage: "Invalid catalog" });
  if (locale !== "ja") return getTitlesPageContent();
  const [official, songs] = await Promise.all([getTitlesPageContent(), getSongCatalog().catch(() => [])]);
  return japaneseConditions(official, songs);
});
