import type { BindingSummary, UserdataSong } from "../../internal/account/shared";
import { createError } from "h3";
import { computeChannel } from "../../infrastructure/da2/compute-channel.ts";

async function current(args: string[]) {
  try {
    const data = JSON.parse((await computeChannel("current", args)).toString("utf8"));
    if (typeof data?.found !== "boolean") throw Error("Invalid current result");
    return data;
  } catch {
    throw createError({ statusCode: 503, statusMessage: "成绩服务暂不可用" });
  }
}

export async function enrichAuthorizedCurrentTitle(binding: BindingSummary) {
  const data = await current([binding.taikoId, "title"]);
  return { ...binding, currentTitle: String(data.title || "").trim() || binding.verifiedTitle };
}

export async function currentSongs(source: string, songNo?: number) {
  const data = await current([source, "songs", ...(songNo === undefined ? [] : [String(songNo)])]);
  // An authorized binding can precede its first successful upload. A missing
  // or invalid worker response is handled separately and never becomes [].
  if (!data.found) return { songs: [] as UserdataSong[], songNo: songNo ?? 0 };
  if (!Array.isArray(data.songs)) throw createError({ statusCode: 503, statusMessage: "无效的成绩数据" });
  return { songs: data.songs as UserdataSong[], songNo: Number(data.songNo) };
}
