import { titleData } from "../../infrastructure/da2/publication-catalog.ts";

const ALLOWED_DATA_NAMES = new Set(["title_wikitable", "title_wikitable_cn", "title_song_relations"]);

export default defineEventHandler(async (event) => {
  const name = String(event.context.params?.name || "");
  if (!ALLOWED_DATA_NAMES.has(name)) {
    throw createError({
      statusCode: 400,
      statusMessage: `Unsupported json name: ${name}`
    });
  }

  setHeader(event, "Cache-Control", "no-store");
  return titleData(name);
});
