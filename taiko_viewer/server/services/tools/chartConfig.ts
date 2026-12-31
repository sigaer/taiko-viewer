import { getSongCatalog } from "../content/songs";
import { chartCollection, courseNumber } from "../content/regionCharts";
import { isArcadeRegion } from "../../../utils/arcadeRegion.ts";
import { publicDataset } from "../../infrastructure/da2/publication-catalog.ts";
import { normalizeViewerLocale } from "~/server/utils/locale";
import { translateServerMessage } from "~/server/utils/server-messages";

const BPM_RE = /^\d+(?:-\d+)?$/;
const PATTERN_RE = /^[ox]+$/i;
const LEVEL_RE = /^[鬼裏松竹梅](?:[1-9]|10)$/;
const COURSE_ALIASES: Record<string, string> = {
  かんたん: "梅", ふつう: "竹", むずかしい: "松", おに: "鬼", 裏譜面: "裏", 里: "裏"
};

const LEVEL_MAP: Record<string, string> = {
  裏: "dit",
  松: "ard",
  竹: "mal",
  梅: "asy"
};

const LETTER_MAP: Record<string, Record<string, string>> = {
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

type ParsedQuery =
  | { mode: "bpm_only"; bpmStr: string }
  | { mode: "bpm_level_only"; bpmStr: string; level: string }
  | { mode: "pattern"; division: string; patternName: string; bpmStr?: string; level?: string };

type PatternData = {
  by_bpm: Record<string, string[]>;
  by_level: Record<string, string[]>;
  by_tag: Record<string, string[]>;
  song_meta: Record<string, { id?: number; song_name?: string; song_name_jp?: string }>;
};

export type ChartConfigResult = {
  lines: string[];
};

const loadPatternData = async (): Promise<PatternData> => {
  const data = await publicDataset("analyze_result_filtered");
  return JSON.parse(data.toString("utf8")) as PatternData;
};

export const parseChartConfigQuery = (commandText: string): ParsedQuery | null => {
  const argsText = commandText.normalize("NFKC").replace(/^(?:查配置|配置検索)\s*/i, "").trim()
    .replace(/(かんたん|ふつう|むずかしい|おに|裏譜面|里|[鬼裏松竹梅])\s*[★☆]?\s*(?=\d)/gu,
      (_, name: string) => COURSE_ALIASES[name] ?? name);
  if (!argsText) {
    return null;
  }

  const tokens = argsText.split(/\s+/);
  if (tokens.length === 1 && BPM_RE.test(tokens[0])) {
    return { mode: "bpm_only", bpmStr: tokens[0] };
  }
  if (
    tokens.length === 2 &&
    tokens.some((token) => BPM_RE.test(token)) &&
    tokens.some((token) => LEVEL_RE.test(token))
  ) {
    return {
      mode: "bpm_level_only",
      bpmStr: tokens.find((token) => BPM_RE.test(token))!,
      level: tokens.find((token) => LEVEL_RE.test(token))!
    };
  }

  let division = "16";
  let tokenIndex = 0;
  if (tokens.length >= 2 && BPM_RE.test(tokens[0]) && PATTERN_RE.test(tokens[1])) {
    division = tokens[0];
    tokenIndex = 1;
  }

  if (tokenIndex >= tokens.length) {
    return null;
  }

  const patternName = tokens[tokenIndex].toLowerCase();
  if (!PATTERN_RE.test(patternName)) {
    return null;
  }

  let bpmStr: string | undefined;
  let level: string | undefined;
  const remainTokens = tokens.slice(tokenIndex + 1);
  if (remainTokens.length) {
    const first = remainTokens.shift()!;
    if (BPM_RE.test(first)) {
      bpmStr = first;
      if (remainTokens.length) {
        const second = remainTokens.shift()!;
        if (!LEVEL_RE.test(second)) {
          return null;
        }
        level = second;
      }
    } else if (LEVEL_RE.test(first)) {
      level = first;
    } else {
      return null;
    }
  }

  if (remainTokens.length) {
    return null;
  }

  return { mode: "pattern", division, patternName, bpmStr, level };
};

const parseBpmRange = (bpmStr?: string): [number, number] | null => {
  if (!bpmStr) {
    return null;
  }
  if (bpmStr.includes("-")) {
    const [lo, hi] = bpmStr.split("-", 2).map((value) => Number(value));
    return [Math.min(lo, hi), Math.max(lo, hi)];
  }
  const bpm = Number(bpmStr);
  return [bpm, bpm];
};

const collectBpmIds = (byBpm: Record<string, string[]>, bpmRange: [number, number] | null) => {
  if (!bpmRange) {
    return new Set<string>();
  }
  const ids = new Set<string>();
  for (const [bpm, list] of Object.entries(byBpm)) {
    if (Number(bpm) >= bpmRange[0] && Number(bpm) <= bpmRange[1]) list.forEach(id => ids.add(id));
  }
  return ids;
};

const collectLevelIds = (byLevel: Record<string, string[]>, level?: string) => {
  if (!level) {
    return new Set<string>();
  }
  const levelNumber = level.slice(1);
  const levelRank = level[0];
  const targetDiff = byLevel[String(levelNumber)] || [];

  if (levelRank === "鬼") {
    return new Set(targetDiff.filter((id) => id.endsWith("dit") || id.endsWith("Oni")));
  }

  const suffix = LEVEL_MAP[levelRank] || "";
  return new Set(targetDiff.filter((id) => id.slice(-3) === suffix));
};

const resolveSongName = (songMeta: PatternData["song_meta"], title: string, locale: string) => {
  const meta = songMeta[title] || {};
  return locale === "ja" ? meta.song_name_jp || title : meta.song_name || meta.song_name_jp || title;
};

const sampleItems = <T>(items: T[], limit = 10) => {
  if (items.length <= limit) {
    return items;
  }
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, limit);
};

const formatItems = (ids: string[], songMeta: PatternData["song_meta"], locale: string) =>
  ids.map((songId) => {
    const [title, course] = songId.split("||", 2);
    return `${resolveSongName(songMeta, title, locale)} ${LETTER_MAP[locale]?.[course] || LETTER_MAP.zh[course] || course}`;
  });

export const queryChartConfig = async (queryText: string, locale = "zh", region?: unknown): Promise<ChartConfigResult> => {
  const normalizedLocale = normalizeViewerLocale(locale);
  const parsed = parseChartConfigQuery(queryText.trim());
  if (!parsed) {
    throw createError({
      statusCode: 400,
      statusMessage: translateServerMessage(
        normalizedLocale,
        "toolsApi.chartConfig.invalidFormat",
        undefined,
        "格式不正确，应为：查配置 [分音符] 配置 [BPM] [难度]；省略分音符时默认按16分，也可仅输入 BPM 或 BPM+难度。"
      )
    });
  }

  const patternData = await loadPatternData();
  const { by_bpm: byBpm, by_level: byLevel, by_tag: byTag, song_meta: songMeta } = patternData;
  const bpmRange = parseBpmRange(parsed.bpmStr);
  const charts = isArcadeRegion(region) ? chartCollection(await getSongCatalog(), region) : null;
  const regionalMatch = (id: string, level?: string) => {
    if (!charts) return true;
    const [title, course] = id.split("||", 2);
    if (!course) return false;
    const difficulty = courseNumber(course);
    const meta = songMeta[title];
    const song = meta?.id ? charts.byId.get(Number(meta.id)) : charts.byTitle([title, meta?.song_name, meta?.song_name_jp], difficulty);
    const star = charts.star(song, difficulty);
    if (!level) return star > 0;
    return star === Number(level.slice(1)) && (level[0] === "鬼" ? difficulty >= 4 : course.endsWith(LEVEL_MAP[level[0]]));
  };
  const match = (ids: Set<string>, level?: string) => {
    if (charts) return new Set([...ids].filter(id => regionalMatch(id, level)));
    if (!level) return ids;
    const pool = collectLevelIds(byLevel, level);
    return new Set([...ids].filter(id => pool.has(id)));
  };

  if (parsed.mode === "bpm_only") {
    const bpmIds = match(collectBpmIds(byBpm, bpmRange));
    if (!bpmIds.size) {
      return {
        lines: [translateServerMessage(normalizedLocale, "toolsApi.chartConfig.noBpmMatch", undefined, "未找到满足该 BPM 条件的歌曲。")]
      };
    }
    const songNames = [...new Set([...bpmIds].map((id) => resolveSongName(songMeta, id.split("||", 1)[0], normalizedLocale)))].sort();
    const songShow = sampleItems(songNames, 10);
    const lines = [
      translateServerMessage(normalizedLocale, "toolsApi.chartConfig.songMatches", undefined, "为您找到以下歌曲："),
      translateServerMessage(normalizedLocale, "toolsApi.chartConfig.bpmMatchCount", { count: songNames.length }, `【BPM匹配】${songNames.length} 首`)
    ];
    if (songNames.length > 10) {
      lines.push(translateServerMessage(normalizedLocale, "toolsApi.chartConfig.randomTen", undefined, "（随机返回10条）"));
    }
    lines.push(...songShow);
    return { lines };
  }

  if (parsed.mode === "bpm_level_only") {
    const matchedIds = [...match(collectBpmIds(byBpm, bpmRange), parsed.level)];
    if (!matchedIds.length) {
      return {
        lines: [
          translateServerMessage(
            normalizedLocale,
            "toolsApi.chartConfig.noBpmLevelMatch",
            undefined,
            "未找到满足该 BPM 和难度条件的谱面。"
          )
        ]
      };
    }
    const matchShow = sampleItems(matchedIds, 10);
    const lines = [
      translateServerMessage(normalizedLocale, "toolsApi.chartConfig.chartMatches", undefined, "为您找到以下谱面："),
      translateServerMessage(
        normalizedLocale,
        "toolsApi.chartConfig.bpmLevelMatchCount",
        { count: matchedIds.length },
        `【BPM+难度匹配】${matchedIds.length} 条`
      )
    ];
    if (matchedIds.length > 10) {
      lines.push(translateServerMessage(normalizedLocale, "toolsApi.chartConfig.randomTen", undefined, "（随机返回10条）"));
    }
    lines.push(...formatItems(matchShow, songMeta, normalizedLocale));
    return { lines };
  }

  const dp = `${parsed.division} ${parsed.patternName}`;
  const exactList = byTag[dp] || [];
  const exactSet = new Set(exactList);

  const substrSet = new Set<string>();
  if (parsed.patternName.length >= 6) {
    const prefix = `${parsed.division} `;
    for (const [tagKey, ids] of Object.entries(byTag)) {
      if (!tagKey.startsWith(prefix)) {
        continue;
      }
      const longPat = tagKey.slice(prefix.length).toLowerCase();
      if (longPat.includes(parsed.patternName)) {
        ids.forEach((id) => substrSet.add(id));
      }
    }
    substrSet.forEach((id) => {
      if (exactSet.has(id)) {
        substrSet.delete(id);
      }
    });
  }

  if (!exactSet.size && !substrSet.size) {
    return { lines: [translateServerMessage(normalizedLocale, "toolsApi.chartConfig.noPatternMatch", undefined, "未找到匹配的谱面")] };
  }

  const applyFilters = (songIds: Set<string>) => {
    let filtered = new Set(songIds);
    if (bpmRange) {
      const bpmIds = collectBpmIds(byBpm, bpmRange);
      filtered = new Set([...filtered].filter((id) => bpmIds.has(id)));
    }
    return [...match(filtered, parsed.level)];
  };

  const exactRes = applyFilters(exactSet);
  const substrRes = applyFilters(substrSet);
  if (!exactRes.length && !substrRes.length) {
    return {
      lines: [translateServerMessage(normalizedLocale, "toolsApi.chartConfig.noFilteredMatch", undefined, "未找到满足该条件的谱面。")]
    };
  }

  const lines = [translateServerMessage(normalizedLocale, "toolsApi.chartConfig.chartMatches", undefined, "为您找到以下谱面：")];
  if (exactRes.length) {
    lines.push(
      translateServerMessage(normalizedLocale, "toolsApi.chartConfig.exactMatchCount", { count: exactRes.length }, `【精确匹配】${exactRes.length} 条`)
    );
    if (exactRes.length > 10) {
      lines.push(translateServerMessage(normalizedLocale, "toolsApi.chartConfig.randomTen", undefined, "（随机返回10条）"));
    }
    lines.push(...formatItems(sampleItems(exactRes, 10), songMeta, normalizedLocale));
  }
  if (parsed.patternName.length >= 6 && substrRes.length) {
    lines.push(
      translateServerMessage(normalizedLocale, "toolsApi.chartConfig.containsMatchCount", { count: substrRes.length }, `【子串匹配】${substrRes.length} 条`)
    );
    if (substrRes.length > 10) {
      lines.push(translateServerMessage(normalizedLocale, "toolsApi.chartConfig.randomTen", undefined, "（随机返回10条）"));
    }
    lines.push(...formatItems(sampleItems(substrRes, 10), songMeta, normalizedLocale));
  }
  return { lines };
};
