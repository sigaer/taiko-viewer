import { createHash, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type { H3Event } from "h3";
import { createError, getHeader } from "h3";
import { accountRequest, withManualWrite, type ManualActor as ManualOwner } from "../../infrastructure/da2/account-channel";
import { blankManualUserdata, normalizeManualNickname as normalizeNickname } from "../../internal/account/manual-creation-data";
import { normalizeManualIdentityKey } from "../../internal/account/manual-ownership";
import { withDomainScoreRead } from "../../services/taiko-domain/publication";
import {
  formatLocalTimestamp,
  readUserdata,
  rebuildUserdataAchievement,
  type EditableSongFields,
  type UserdataSong,
  withUserdataWriteLock,
  writeUserdataWithHistory
} from "~/server/internal/account/shared";

type ManualScoreInput = {
  songNo?: unknown;
  level?: unknown;
  title?: unknown;
  titleJp?: unknown;
  values?: EditableSongFields;
};

const CLAIM_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const CLAIM_TTL_MS = 10 * 60 * 1000;
const MUTABLE_SCORE_KEYS = [
  "high_score",
  "best_score_rank",
  "good_cnt",
  "ok_cnt",
  "ng_cnt",
  "pound_cnt",
  "combo_cnt",
  "stage_cnt",
  "clear_cnt",
  "full_combo_cnt",
  "dondaful_combo_cnt"
] as const;

const normalizeClaimCode = (value: unknown) =>
  String(value || "").trim().toUpperCase().replace(/[\s-]+/g, "");

const claimSecret = () => {
  const config = useRuntimeConfig();
  const secret = String(
    config.manualClaimSecret ||
      process.env.TAIKO_MANUAL_CLAIM_SECRET ||
      process.env.TAIKO_BOT_SERVICE_TOKEN ||
      ""
  ).trim();
  if (!secret) throw createError({ statusCode: 500, statusMessage: "手动账号认领密钥未配置" });
  return secret;
};

const hashClaimCode = (code: string) =>
  createHash("sha256").update(`${claimSecret()}:${code}`).digest("hex");

const generateClaimCode = () =>
  Array.from({ length: 8 }, () => CLAIM_ALPHABET[randomInt(0, CLAIM_ALPHABET.length)]).join("");

type Receipt = { ok: true; taikoId: string; nickname: string; backup?: string; operationId?: string };
function command(manual: ManualOwner, operation: string, taikoId?: string, args: object = {}, blank?: object) {
  if (manual.kind === "bot") normalizeManualIdentityKey(manual.identityKey);
  return accountRequest<Receipt>("manual", { manual, operation, taikoId, args, blank });
}

export async function createManualAccount(owner: ManualOwner, nicknameInput: unknown, requestId?: unknown) {
  const nickname = normalizeNickname(nicknameInput);
  const operationId = String(requestId ?? randomUUID().replaceAll("-", ""));
  if (!/^[a-f0-9]{32}$/.test(operationId)) throw createError({statusCode:400,statusMessage:"创建请求标识无效"});
  const id = "98" + Array.from({length:16}, () => randomInt(0,10)).join("");
  const blank = blankManualUserdata(id, nickname, formatLocalTimestamp());
  const {taikoId} = await command(owner, "create", id, {operationId, nickname}, blank);
  return {ok:true, taikoId, nickname, displayName:nickname, source:"manual", isManual:true};
}

async function getOwnerTaikoId(owner: ManualOwner, requested?: unknown) {
  return (await command(owner, "resolve", String(requested || "").trim())).taikoId;
}

function edit<T>(owner: ManualOwner, id: string, task: () => Promise<T>, nickname?: string) {
  return withManualWrite(owner, id, () => withUserdataWriteLock(id, task), nickname);
}

export async function renameManualAccount(owner: ManualOwner, taikoId: string, nicknameInput: unknown) {
  const nickname = normalizeNickname(nicknameInput);
  return edit(owner, taikoId, async () => {
    const userdata = await readUserdata(taikoId);
    const profile = (userdata.profile ||= {});
    profile.mydon_name = nickname;
    const costume = ((profile.gameCostume ||= {}) as Record<string, unknown>);
    costume.mydon_name = nickname;
    await writeUserdataWithHistory(taikoId, userdata, "manual-rename");
    return {ok:true, nickname};
  }, nickname);
}

export async function setManualAccountVisibility(owner: ManualOwner, taikoId: string, visibleInput: unknown) {
  if (owner.kind !== "bot") throw createError({statusCode:400,statusMessage:"viewer 账号公开状态由个人档案隐私设置管理"});
  const visible = Number(visibleInput || 0) ? 1 : 0;
  await command(owner, "visibility", taikoId, {visible});
  return {ok:true, visible};
}

export async function issueManualClaimCode(owner: ManualOwner, taikoId: string) {
  const code = generateClaimCode();
  const expiresAt = new Date(Date.now() + CLAIM_TTL_MS).toISOString();
  await command(owner, "issue", taikoId, {hash:hashClaimCode(code), expiresAt});
  return {ok:true, code, expiresAt};
}

export async function claimManualAccount(owner: ManualOwner, codeInput: unknown) {
  const code = normalizeClaimCode(codeInput);
  if (!/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/.test(code)) {
    throw createError({statusCode:400,statusMessage:"认领码格式无效"});
  }
  return command(owner, "claim", undefined, {hash:hashClaimCode(code)});
}

export async function detachManualAccount(owner: ManualOwner, requested?: unknown) {
  await command(owner, "detach", String(requested || "").trim());
  return {ok:true};
}

export async function permanentlyDeleteManualAccount(owner: ManualOwner, requested?: unknown, confirmed?: unknown) {
  if (confirmed !== true) throw createError({statusCode:409,statusMessage:"永久删除需要二次确认"});
  const id = String(requested || "").trim() || await getOwnerTaikoId(owner);
  const {backup, operationId} = await command(owner, "delete", id, {confirmed});
  return {ok:true, backup, operationId};
}

const normalizeScoreIdentity = (songNoInput: unknown, levelInput: unknown) => {
  const songNo = Number(songNoInput || 0);
  const level = Number(levelInput || 0);
  if (!Number.isInteger(songNo) || songNo <= 0 || !Number.isInteger(level) || level < 1 || level > 5) {
    throw createError({ statusCode: 400, statusMessage: "歌曲 ID 或难度无效" });
  }
  return { songNo, level };
};

const normalizeScoreValues = (values: EditableSongFields | undefined) => {
  const output: Partial<UserdataSong> = {};
  for (const key of MUTABLE_SCORE_KEYS) {
    const raw = values?.[key];
    if (raw === undefined || raw === null || raw === "") continue;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 0) {
      throw createError({ statusCode: 400, statusMessage: `${key} 必须是非负整数` });
    }
    output[key] = value;
  }
  return output;
};

export const upsertManualScore = async (
  owner: ManualOwner,
  requestedTaikoId: unknown,
  input: ManualScoreInput
) => {
  const taikoId = await getOwnerTaikoId(owner, requestedTaikoId);
  const { songNo, level } = normalizeScoreIdentity(input.songNo, input.level);
  const values = normalizeScoreValues(input.values);
  return edit(owner, taikoId, async () => {
    const userdata = await readUserdata(taikoId);
    const songs = (userdata.songs ||= []);
    let song = songs.find((row) => Number(row.song_no) === songNo && Number(row.level) === level);
    const created = !song;
    if (!song) {
      const title = String(input.title || "").trim();
      song = {
        song_no: songNo,
        level,
        song_name: title || undefined,
        song_name_jp: String(input.titleJp || "").trim() || undefined,
        option_flg: [1, 0, 0, "00"],
        highscore_mode: 0
      };
      songs.push(song);
    }
    Object.assign(song, values);
    const totalJudgements =
      Number(song.good_cnt || 0) + Number(song.ok_cnt || 0) + Number(song.ng_cnt || 0);
    if (Number(song.combo_cnt || 0) > totalJudgements && totalJudgements > 0) {
      throw createError({ statusCode: 400, statusMessage: "最大连击不能超过良、可、不可的总物量" });
    }
    const stamp = formatLocalTimestamp();
    song.update_datetime = stamp;
    if (values.high_score !== undefined) song.highscore_datetime = stamp;
    rebuildUserdataAchievement(userdata);
    await writeUserdataWithHistory(taikoId, userdata, "manual-score");
    return { ok: true, created, taikoId, item: song, manual: true };
  });
};

export const getManualScore = async (
  owner: ManualOwner,
  requestedTaikoId: unknown,
  songNoInput: unknown,
  levelInput: unknown
) => {
  const taikoId = await getOwnerTaikoId(owner, requestedTaikoId);
  const { songNo, level } = normalizeScoreIdentity(songNoInput, levelInput);
  return withDomainScoreRead(taikoId, async () => {
    await getOwnerTaikoId(owner, taikoId);
    const userdata = await readUserdata(taikoId);
    const item = (userdata.songs || []).find(
      (song) => Number(song.song_no) === songNo && Number(song.level) === level
    );
    if (!item) throw createError({ statusCode: 404, statusMessage: "未找到该谱面成绩" });
    return { ok: true, taikoId, item, manual: true };
  });
};

export const deleteManualScore = async (
  owner: ManualOwner,
  requestedTaikoId: unknown,
  songNoInput: unknown,
  levelInput: unknown,
  confirmed?: unknown
) => {
  if (confirmed !== true) throw createError({ statusCode: 409, statusMessage: "删除成绩需要二次确认" });
  const taikoId = await getOwnerTaikoId(owner, requestedTaikoId);
  const { songNo, level } = normalizeScoreIdentity(songNoInput, levelInput);
  return edit(owner, taikoId, async () => {
    const userdata = await readUserdata(taikoId);
    const songs = userdata.songs || [];
    const index = songs.findIndex(
      (song) => Number(song.song_no) === songNo && Number(song.level) === level
    );
    if (index < 0) throw createError({ statusCode: 404, statusMessage: "未找到该谱面成绩" });
    songs.splice(index, 1);
    rebuildUserdataAchievement(userdata);
    await writeUserdataWithHistory(taikoId, userdata, "manual-score-delete");
    return { ok: true, taikoId };
  });
};

export const requireBotService = (event: H3Event) => {
  const expected = String(
    useRuntimeConfig().botServiceToken || process.env.TAIKO_BOT_SERVICE_TOKEN || ""
  ).trim();
  const actual = String(getHeader(event, "x-taiko-bot-token") || "").trim();
  if (!expected || !actual) throw createError({ statusCode: 401, statusMessage: "bot 服务认证失败" });
  const left = Buffer.from(expected);
  const right = Buffer.from(actual);
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    throw createError({ statusCode: 401, statusMessage: "bot 服务认证失败" });
  }
  return actual;
};

export const resolveManualTaikoIdForOwner = getOwnerTaikoId;
