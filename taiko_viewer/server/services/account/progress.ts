import { playerPresentation, type Presentation } from "../../internal/account/presentation.ts";
import {computeChannel} from '../../infrastructure/da2/compute-channel.ts';
import {assertBindingIdentity,captureBindingIdentity} from '../../internal/account/binding-identity';
import { catalogDataset } from '../../infrastructure/da2/catalog.ts';
import { withDomainScoreRead } from "../taiko-domain/publication";
import { failProgressPython, failProgressOutput } from "./progress-errors";
import { toJpeg } from "./image-encoding";
import {
  getCurrentBindingRow,
  userdataFileExists
} from "~/server/internal/account/shared";

export type ProgressKind = "dani" | "constant" | "star" | "named";
export type ConstantProgressMode = "pass" | "comprehensive";

export interface ProgressOptions {
  dani: Array<{ version: string; grades: string[] }>;
  constants: {
    pass: string[];
    comprehensive: string[];
  };
  stars: number[];
  named: string[];
  pages: {
    pass: Record<string, number>;
    comprehensive: Record<string, number>;
    star: Record<string, number>;
    named: Record<string, number>;
  };
}

export interface ProgressImageRequest {
  kind?: string;
  version?: string;
  grade?: string;
  constant?: string;
  mode?: string;
  star?: number;
  name?: string;
  page?: number;
}

const ensureBindingWithUserdata = async (userId: number) => {
  const binding = await getCurrentBindingRow(userId);
  if (!binding) {
    throw createError({ statusCode: 400, statusMessage: "请先绑定鼓众 ID" });
  }
  const present = await withDomainScoreRead(binding.taiko_id, () => userdataFileExists(binding.taiko_id));
  if (!present) {
    throw createError({
      statusCode: 404,
      statusMessage: "未找到本地成绩数据，请先在「多端同步」更新数据"
    });
  }
  return binding;
};

type RegionalOptions = Omit<ProgressOptions, "dani">;
const menus = new Map<string, { key: string; reading: Promise<RegionalOptions> }>();

async function regionalOptions(view: Presentation, baseRevision: string) {
  const release = await catalogDataset("song_data.json", 16 * 1024 * 1024, 10000);
  const key = [baseRevision, release.releaseRevision, release.digest].join("/");
  const cached = menus.get(view.region);
  if (cached?.key === key) return cached.reading;
  // Only public catalogue information is shared. A failed worker must not
  // poison subsequent requests or silently substitute mainland page counts.
  const reading = computeChannel("progress-options", [], undefined, view).then(buffer => {
    if (buffer.length > 1024 * 1024) failProgressOutput("region-options");
    const menu = JSON.parse(buffer.toString("utf8")) as RegionalOptions;
    if (!menu.pages?.star || !menu.stars?.length || !Array.isArray(menu.named)
      || !Array.isArray(menu.constants?.pass) || !Array.isArray(menu.constants?.comprehensive))
      failProgressOutput("region-options");
    return menu;
  });
  menus.set(view.region, { key, reading });
  try { return await reading; }
  catch (error) {
    if (menus.get(view.region)?.reading === reading) menus.delete(view.region);
    failProgressPython("region-options", error);
  }
}

export const getProgressOptions = async (view?: Presentation): Promise<ProgressOptions> => {
  const { rows, digest } = await catalogDataset<ProgressOptions>('progress-options-v1', 1024*1024, 1);
  if (rows.length !== 1 || !rows[0]?.pages || !rows[0].stars?.length || !rows[0].constants ||
      !Array.isArray(rows[0].dani) || !Array.isArray(rows[0].named)) failProgressOutput('options');
  if (view && view.region !== "cn") {
    const menu = await regionalOptions(view, digest);
    return { ...menu, dani: rows[0].dani };
  }
  return rows[0];
};

export const getPlayerProgressOptions = async (userId: number, preferences: Presentation) => {
  const binding = await getCurrentBindingRow(userId);
  return getProgressOptions(playerPresentation(binding?.source, preferences));
};

const assertChoice = (valid: boolean, message: string) => {
  if (!valid) throw createError({ statusCode: 400, statusMessage: message });
};

export const getProgressImageBuffer = async (userId: number, request: ProgressImageRequest, preferences?: Presentation) => {
  const binding = captureBindingIdentity(await ensureBindingWithUserdata(userId));
  const view = playerPresentation(binding.source, preferences);
  const options = await getProgressOptions(view);
  const kind = String(request.kind || "") as ProgressKind;
  const requestedPage = request.page === undefined ? 1 : Number(request.page);
  assertChoice(Number.isFinite(requestedPage) && Number.isInteger(requestedPage), "请选择有效的页码");
  const page = Math.min(9999, Math.max(1, requestedPage || 1));
  const args = [binding.taiko_id, kind, String(page)];

  if (kind === "dani") {
    const version = String(request.version || "");
    const grade = String(request.grade || "");
    const versionOptions = options.dani.find((item) => item.version === version);
    assertChoice(Boolean(versionOptions?.grades.includes(grade)), "请选择有效的段位版本和段位");
    args.push(version, grade);
  } else if (kind === "constant") {
    const mode = String(request.mode || "") as ConstantProgressMode;
    const constant = String(request.constant || "");
    assertChoice(mode === "pass" || mode === "comprehensive", "请选择有效的定数模式");
    assertChoice(options.constants[mode].includes(constant), "当前模式下没有这个定数进度表");
    args.push(mode, constant);
  } else if (kind === "star") {
    const star = Number(request.star);
    assertChoice(options.stars.includes(star), "请选择有效的星级");
    args.push(String(star));
  } else if (kind === "named") {
    const name = String(request.name || "");
    assertChoice(options.named.includes(name), "请选择有效的全良难度进度");
    args.push(name);
  } else {
    throw createError({ statusCode: 400, statusMessage: "请选择有效的进度类型" });
  }

  const buffer = await computeChannel('progress', args, undefined, view)
    .catch(error => failProgressPython(`render-${kind}`, error));
  assertBindingIdentity(binding, await getCurrentBindingRow(userId));
  if (!Buffer.isBuffer(buffer) || buffer.length < 8 || !buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    failProgressOutput(`render-${kind}`);
  }
  // The worker contract stays PNG and is checked above; only the response is JPEG.
  return toJpeg(buffer);
};
