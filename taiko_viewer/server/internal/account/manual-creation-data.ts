import { createError } from "h3";
import type { LegacyScorePayload as UserdataPayload } from "../../domain/score-read-contract";

export function normalizeManualNickname(value: unknown) {
 const nickname = String(value || "").trim();
 if (!nickname) throw createError({ statusCode: 400, statusMessage: "请输入账号昵称" });
 if ([...nickname].length > 24) throw createError({ statusCode: 400, statusMessage: "昵称最多 24 个字符" });
 return nickname;
}
export const blankManualUserdata = (taikoId: string, nickname: string, stamp: string): UserdataPayload => ({
 _meta: { full: true, source: "manual", schema_version: 2, manual: true, ts: stamp },
 profile: { mydon_name: nickname, userid: taikoId, province: "手动录入", is_disp_dan_on: false,
  gameCostume: { titleplate_id: 0, title: "手动录入", mydon_name: nickname,
   costume_1: 0, costume_2: 0, costume_3: 0, costume_4: 0, costume_5: 0,
   color_limb: 0, color_body: 0, color_face: 0, got_dan_max: 0,
   is_disp_dan_on: false, is_disp_tojiru_on: 0, dan_name: { grade: "00", level: 0 } } },
 songs: [], achievement: { count_level: 1, ary_crown_count: [0, 0, 0], ary_score_rank_count: [0, 0, 0, 0, 0, 0, 0] }
});
