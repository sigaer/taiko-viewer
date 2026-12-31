import { playerPresentation, type Presentation } from "../../internal/account/presentation.ts";
import { hirobaDress } from "../../services/account/hiroba-dress.ts";
import { createError } from "h3";
import { getCurrentBindingRow, userdataFileExists } from "../../internal/account/shared";
import { assertBindingIdentity } from "../../internal/account/binding-identity.ts";
import { withPersonalScoreRead } from "../../services/account/personal";
import { computeChannel } from "../../infrastructure/da2/compute-channel.ts";
import { readShowcase, replaceShowcase } from "../../infrastructure/da2/my-don.ts";

const MAX_MY_DON_SHOWCASE_TITLES = 5;
const DEFAULT_MY_DON_SHOWCASE_LAYOUT = "nickname";
const MY_DON_SHOWCASE_LAYOUTS = new Set(["nickname", "full", "full_gold"]);
export type MyDonShowcaseLayout = "nickname" | "full" | "full_gold";

export type MyDonShowcaseTitleOption = {
  titleName: string;
  plateId: number;
  requirementType: string;
  difficultyScope: string;
  conditionText: string;
  songNames: string[];
  songIds: number[];
  constValue: number;
  isMultiSong: boolean;
  source: "official" | "custom";
  customTitleId: number | null;
  difficultyLevel: number | null;
  plateStyle: "silver" | "gold" | "rainbow" | null;
};

export type MyDonShowcaseSettings = {
  bindingId: number | null;
  taikoId: string | null;
  hasUserdata: boolean;
  isCustom: boolean;
  layoutMode: MyDonShowcaseLayout;
  selectedTitles: string[];
  availableTitles: MyDonShowcaseTitleOption[];
};

const normalizeShowcaseLayout = (value: unknown): MyDonShowcaseLayout => {
  const layout = String(value || DEFAULT_MY_DON_SHOWCASE_LAYOUT).trim().toLowerCase();
  if (!MY_DON_SHOWCASE_LAYOUTS.has(layout)) {
    throw createError({ statusCode: 400, statusMessage: "不支持的称号构图方式" });
  }
  return layout as MyDonShowcaseLayout;
};

const normalizeShowcaseTitleName = (value: unknown) => String(value || "").replace(/\s+/g, " ").trim();

const dedupeTitleNames = (values: Iterable<unknown>) => {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const rawValue of values) {
    const titleName = normalizeShowcaseTitleName(rawValue);
    if (!titleName || seen.has(titleName)) continue;
    seen.add(titleName);
    result.push(titleName);
  }
  return result;
};

const getBindingMyDonShowcaseCandidates = async (taikoId: string): Promise<MyDonShowcaseTitleOption[]> => {
  const data = await computeChannel("my-don-titles", [taikoId]);
  const titles = JSON.parse(data.toString("utf8"));
  if (!Array.isArray(titles) || titles.some(item => !item?.titleName || !Array.isArray(item.songIds))) {
    throw createError({statusCode:502, statusMessage:"Invalid My Don candidates"});
  }
  return titles;
};

export const getMyDonShowcaseSettings = async (userId: number): Promise<MyDonShowcaseSettings> => {
  const binding = await getCurrentBindingRow(userId);
  if (!binding) {
    return {
      bindingId: null,
      taikoId: null,
      hasUserdata: false,
      isCustom: false,
      layoutMode: DEFAULT_MY_DON_SHOWCASE_LAYOUT,
      selectedTitles: [],
      availableTitles: [],
    };
  }

  const showcase = await readShowcase(binding);
  const selectedTitles = dedupeTitleNames(showcase.titles).slice(0, MAX_MY_DON_SHOWCASE_TITLES);
  const hasUserdata = await userdataFileExists(binding.taiko_id);
  const availableTitles = hasUserdata ? await withPersonalScoreRead(userId, async current => {
    assertBindingIdentity(binding, current);
    return getBindingMyDonShowcaseCandidates(current.taiko_id);
  }) : [];
  const availableMap = new Map(
    availableTitles.map((item) => [normalizeShowcaseTitleName(item.titleName), item.titleName])
  );
  const validSelectedTitles = selectedTitles
    .map((titleName) => availableMap.get(normalizeShowcaseTitleName(titleName)) || "")
    .filter(Boolean)
    .slice(0, MAX_MY_DON_SHOWCASE_TITLES);

  return {
    bindingId: binding.id,
    taikoId: binding.taiko_id,
    hasUserdata,
    isCustom: validSelectedTitles.length > 0,
    layoutMode: normalizeShowcaseLayout(showcase.layout),
    selectedTitles: validSelectedTitles,
    availableTitles,
  };
};

export const updateMyDonShowcaseSettings = async (
  userId: number,
  titleNamesInput: unknown,
  layoutModeInput: unknown,
  bindingId?: unknown
): Promise<MyDonShowcaseSettings> => {
  const binding = await getCurrentBindingRow(userId);
  if (!binding) {
    throw createError({ statusCode: 400, statusMessage: "请先绑定鼓众 ID" });
  }
  if (bindingId !== undefined && String(bindingId) !== String(binding.id))
    throw createError({statusCode:409, statusMessage:"profile-changed"});
  if (!(await userdataFileExists(binding.taiko_id))) {
    throw createError({ statusCode: 400, statusMessage: "当前绑定还没有可用成绩数据，暂时无法自定义称号展示" });
  }

  const shouldUpdateTitles = titleNamesInput !== undefined;
  const titleNames = dedupeTitleNames(
    shouldUpdateTitles
      ? Array.isArray(titleNamesInput) ? titleNamesInput : []
      : (await readShowcase(binding)).titles
  );
  const layoutMode = normalizeShowcaseLayout(
    layoutModeInput === undefined ? binding.mydon_showcase_layout : layoutModeInput
  );
  if (titleNames.length > MAX_MY_DON_SHOWCASE_TITLES) {
    throw createError({
      statusCode: 400,
      statusMessage: `最多只能自定义 ${MAX_MY_DON_SHOWCASE_TITLES} 个称号`,
    });
  }

  const availableTitles = await withPersonalScoreRead(userId, async current => {
    assertBindingIdentity(binding, current);
    return getBindingMyDonShowcaseCandidates(current.taiko_id);
  });
  const availableMap = new Map(
    availableTitles.map((item) => [normalizeShowcaseTitleName(item.titleName), item.titleName])
  );
  const normalizedSelectedTitles: string[] = [];
  for (const rawTitleName of titleNames) {
    const resolvedTitleName = availableMap.get(normalizeShowcaseTitleName(rawTitleName));
    if (!resolvedTitleName) {
      if (shouldUpdateTitles) {
        throw createError({ statusCode: 400, statusMessage: `称号「${rawTitleName}」不在可自定义范围内` });
      }
      continue;
    }
    normalizedSelectedTitles.push(resolvedTitleName);
  }

  await replaceShowcase(
    binding,
    shouldUpdateTitles ? normalizedSelectedTitles : null,
    layoutMode
  );
  return {
    bindingId: binding.id,
    taikoId: binding.taiko_id,
    hasUserdata: true,
    isCustom: normalizedSelectedTitles.length > 0,
    layoutMode,
    selectedTitles: normalizedSelectedTitles,
    availableTitles,
  };
};

export const getMyDonImageBuffer = (userId: number, expected?: unknown, preferences?: Presentation) => withPersonalScoreRead(userId, async binding => {
  if (expected !== undefined && String(expected) !== String(binding.id))
    throw createError({statusCode: 409, statusMessage: "profile-changed"});
  const {layout, titles} = await readShowcase(binding);
  const selected = dedupeTitleNames(titles).slice(0, MAX_MY_DON_SHOWCASE_TITLES);
  const args = [
    binding.taiko_id, "my-don", normalizeShowcaseLayout(layout), ...selected
  ];
  const dress = binding.source === "hiroba" ? await hirobaDress(binding.taiko_id) : undefined;
  const image = await computeChannel("chart", args, dress, playerPresentation(binding.source, preferences));
  if (!image.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) {
    throw createError({statusCode:502, statusMessage:"Invalid My Don PNG"});
  }
  return image;
});
