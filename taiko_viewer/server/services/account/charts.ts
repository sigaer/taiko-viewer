import { playerPresentation, type Presentation } from "../../internal/account/presentation.ts";
import { withPersonalScoreRead } from "./personal";
import { computeChannel } from "../../infrastructure/da2/compute-channel.ts";
import { toJpeg } from "./image-encoding";

const DIM_ALIASES: Record<string, string> = {
  大歌: "big_song",
  大歌力: "big_song",
  节奏: "rhythm",
  节奏处理: "rhythm",
  复合: "complex_proc",
  复合处理: "complex_proc",
  精度: "accuracy_power",
  精度力: "accuracy_power",
  体力: "stamina",
  高速: "speed",
  高速处理: "speed"
};

const TREND_DIM_ALIASES: Record<string, string> = {
  rating: "综合Rating",
  综合: "综合Rating",
  总合: "综合Rating",
  综合rating: "综合Rating",
  ra: "综合Rating",
  大歌: "大歌力",
  大歌力: "大歌力",
  big_song: "大歌力",
  体力: "体力",
  stamina: "体力",
  高速: "高速处理",
  高速处理: "高速处理",
  speed: "高速处理",
  精度: "精度力",
  准度: "精度力",
  良率: "精度力",
  精度力: "精度力",
  accuracy: "精度力",
  节奏: "节奏处理",
  节奏处理: "节奏处理",
  rhythm: "节奏处理",
  复合: "复合处理",
  复合处理: "复合处理",
  complex: "复合处理"
};

const normalizeTrendDim = (token: string) => token.replace(/\s+/g, "").trim().toLowerCase();

const resolveTrendDim = (token: string) => TREND_DIM_ALIASES[normalizeTrendDim(token)];

const resolveB30Dim = (token: string) => DIM_ALIASES[token.trim()];

export { toJpeg };

export const getB30ImageBuffer = async (
  userId: number,
  options: { n?: number; dim?: string; dynamicOrigin?: boolean },
  preferences?: Presentation
) => withPersonalScoreRead(userId, async binding => {
  const N = Math.trunc(Math.min(50, Math.max(1, Number(options.n) || 30)));
  const dimKey = options.dim ? resolveB30Dim(options.dim) : undefined;
  if (options.dim && !dimKey) {
    throw createError({
      statusCode: 400,
      statusMessage: "维度不支持，可用：大歌、节奏、复合、精度、体力、高速"
    });
  }
  const dynamicOrigin = Boolean(options.dynamicOrigin);
  const taikoId = binding.taiko_id;

  return toJpeg(await computeChannel("chart", [taikoId, "best", String(N), dimKey || "", dynamicOrigin ? "1" : "0"], undefined, playerPresentation(binding.source, preferences)));
});

export const getTrendImageBuffer = async (
  userId: number,
  options: {
    n?: number;
    maxDays?: number;
    dim?: string;
    barMode?: boolean;
    showAll?: boolean;
  },
  preferences?: Presentation
) => withPersonalScoreRead(userId, async binding => {
  const N = Math.trunc(Math.min(50, Math.max(1, Number(options.n) || 20)));
  const maxDays = Math.trunc(Math.min(365, Math.max(1, Number(options.maxDays) || 30)));
  const selectedDim = options.dim ? resolveTrendDim(options.dim) : "";
  const barMode = Boolean(options.barMode);
  const showAll = Boolean(options.showAll);
  return toJpeg(await computeChannel("chart", [
    binding.taiko_id, "trend", String(N), String(maxDays), selectedDim || "", barMode ? "1" : "0", showAll ? "1" : "0"
  ], undefined, playerPresentation(binding.source, preferences)));
});

const RECOMMEND_DIM_ALIASES: Record<string, string> = {
  rating: "rating",
  综合: "rating",
  总合: "rating",
  big_song: "daigouryoku",
  daigouryoku: "daigouryoku",
  大歌力: "daigouryoku",
  大歌: "daigouryoku",
  stamina: "stamina",
  体力: "stamina",
  speed: "speed",
  高速: "speed",
  高速处理: "speed",
  accuracy_power: "accuracy_power",
  精度: "accuracy_power",
  准度: "accuracy_power",
  良率: "accuracy_power",
  精度力: "accuracy_power",
  rhythm: "rhythm",
  节奏: "rhythm",
  节奏处理: "rhythm",
  complex: "complex",
  复合: "complex",
  复合处理: "complex"
};

const normalizeRecommendDim = (token: string) => token.replace(/\s+/g, "").trim().toLowerCase();

export const resolveRecommendDim = (token: string) => {
  const trimmed = token.trim();
  if (!trimmed) {
    return { dimKey: "rating", dimLabel: "rating" };
  }
  const dimKey = RECOMMEND_DIM_ALIASES[trimmed] || RECOMMEND_DIM_ALIASES[normalizeRecommendDim(trimmed)];
  return dimKey ? { dimKey, dimLabel: trimmed } : null;
};

export const getRecommendImageBuffer = async (
  userId: number,
  options: { n?: number; dim?: string },
  preferences?: Presentation
) => withPersonalScoreRead(userId, async binding => {
  const limit = Math.trunc(Math.min(50, Math.max(1, Number(options.n) || 20)));
  const resolved = options.dim ? resolveRecommendDim(options.dim) : { dimKey: "rating", dimLabel: "rating" };
  if (!resolved) {
    throw createError({
      statusCode: 400,
      statusMessage: "维度不支持。可用：rating/综合、大歌力、体力、高速处理、精度力、节奏处理、复合处理"
    });
  }

  return toJpeg(await computeChannel("chart", [binding.taiko_id, "recommend", String(limit), resolved.dimKey, resolved.dimLabel], undefined, playerPresentation(binding.source, preferences)));
});

export const getWordCloudImageBuffer = async (userId: number, preferences?: Presentation) => withPersonalScoreRead(userId, async binding => {
  return toJpeg(await computeChannel("chart", [binding.taiko_id, "cloud"], undefined, playerPresentation(binding.source, preferences)));
});
