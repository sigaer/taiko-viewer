import { getSongCatalog } from "../content/songs";
import { chartCollection, courseNumber } from "../content/regionCharts";
import { isArcadeRegion } from "../../../utils/arcadeRegion.ts";
import { publicDataset } from "../../infrastructure/da2/publication-catalog.ts";
import { normalizeViewerLocale } from "~/server/utils/locale";
import { translateServerMessage } from "~/server/utils/server-messages";

const COURSE_MAP: Record<string, Record<string, string>> = {
  zh: {
    Edit: "里谱",
    Oni: "魔王",
    Hard: "困难",
    Normal: "一般",
    Easy: "简单"
  },
  ja: {
    Edit: "裏譜面",
    Oni: "おに",
    Hard: "むずかしい",
    Normal: "ふつう",
    Easy: "かんたん"
  }
};

type NoteCountData = Record<string, Record<string, Record<string, number>>>;

const loadNoteCountData = async () => {
  const data = await publicDataset("tja_note_counts");
  return JSON.parse(data.toString("utf8")) as NoteCountData;
};

export type NoteCountResult = {
  total: number;
  items: Array<{ title: string; course: string }>;
  truncated: boolean;
};

export const queryNoteCount = async (count: number, locale = "zh", region?: unknown): Promise<NoteCountResult> => {
  const normalizedLocale = normalizeViewerLocale(locale);
  if (!Number.isFinite(count) || count < 0) {
    throw createError({
      statusCode: 400,
      statusMessage: translateServerMessage(normalizedLocale, "toolsApi.noteCount.invalidCount", undefined, "物量必须为非负整数")
    });
  }

  const data = await loadNoteCountData();
  const regional = isArcadeRegion(region);
  const charts = regional || normalizedLocale === "ja" ? chartCollection(await getSongCatalog(), region) : null;
  const hits: Array<{ title: string; course: string }> = [];

  for (const [title, courses] of Object.entries(data)) {
    for (const [courseLevel, counts] of Object.entries(courses)) {
      const courseKey = courseLevel.split("|")[0];
      const course = COURSE_MAP[normalizedLocale]?.[courseKey] || COURSE_MAP.zh[courseKey] || courseKey;
      const value = counts.total;
      if (value === undefined || value === null) {
        continue;
      }
      if (Number(value) === count) {
        const song = charts?.byTitle([title], courseNumber(courseKey));
        if (regional && !song) continue;
        const name = normalizedLocale === "ja" ? song?.song_name_jp || title : song?.song_name || title;
        hits.push({ title: name, course });
      }
    }
  }

  hits.sort((a, b) => a.title.localeCompare(b.title, normalizedLocale) || a.course.localeCompare(b.course));

  if (!hits.length) {
    return { total: 0, items: [], truncated: false };
  }

  const truncated = hits.length > 20;
  return {
    total: hits.length,
    items: hits.slice(0, 20),
    truncated
  };
};
