import { getScoreChart, resolveCatalogSongId } from "../../services/content/songs";
import { createHash, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type { H3Event } from "h3";
import { createError, getHeader } from "h3";
import { accountRequest, withManualWrite, type ManualActor as ManualOwner } from "../../infrastructure/da2/account-channel";
import { blankManualUserdata, normalizeManualNickname as normalizeNickname } from "../../internal/account/manual-creation-data";
import { normalizeManualIdentityKey } from "../../internal/account/manual-ownership";
import { currentSongs } from "../../services/account/profile-source.ts";
import { scoreIdentity, scoreValues, editScore } from "../../internal/account/score-edit.ts";
import {
  formatLocalTimestamp,
  readUserdata,
  rebuildUserdataAchievement,
  type EditableSongFields,
  getCurrentBindingRow,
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
    const costume = ((profile.gameCostume ||= {}) as Record<string, unknown>);
    if (profile.mydon_name === nickname && costume.mydon_name === nickname) return { ok: true, nickname };
    profile.mydon_name = nickname;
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

export const upsertManualScore = async (
  owner: ManualOwner,
  requestedTaikoId: unknown,
  input: ManualScoreInput
) => {
  const taikoId = await getOwnerTaikoId(owner, requestedTaikoId);
  const { songNo: inputId, level } = scoreIdentity(input.songNo, input.level);
  const { songNo, notes } = await getScoreChart(inputId, level);
  const values = scoreValues(input.values);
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
    if (editScore(song, values, formatLocalTimestamp(), { created, notes })) {
      rebuildUserdataAchievement(userdata);
      await writeUserdataWithHistory(taikoId, userdata, "manual-score");
    }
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
  const { songNo, level } = scoreIdentity(songNoInput, levelInput);
  const current = await currentSongs(taikoId, songNo);
  await getOwnerTaikoId(owner, taikoId);
  const item = current.songs.find(song => Number(song.song_no) === current.songNo && Number(song.level) === level);
  if (!item) throw createError({ statusCode: 404, statusMessage: "未找到该谱面成绩" });
  return { ok: true, taikoId, item, manual: true };
};

export const deleteManualScore = async (
  owner: ManualOwner,
  requestedTaikoId: unknown,
  songNoInput: unknown,
  levelInput: unknown,
  confirmed?: unknown,
  current?: { bindingId?: string }
) => {
  if (confirmed !== true) throw createError({ statusCode: 409, statusMessage: "删除成绩需要二次确认" });
  const taikoId = await getOwnerTaikoId(owner, requestedTaikoId);
  const { songNo: inputId, level } = scoreIdentity(songNoInput, levelInput);
  const songNo = await resolveCatalogSongId(inputId);
  return edit(owner, taikoId, async () => {
    // The score page targets the current selection. Bot commands explicitly
    // address an owned manual account, independent of the Viewer selection.
    if (current && owner.kind === "viewer") {
      const binding = await getCurrentBindingRow(owner.userId);
      if (binding?.source !== "manual" || binding.taiko_id !== taikoId ||
          (current.bindingId !== undefined && String(binding.id) !== current.bindingId)) {
        throw createError({ statusCode: 409, statusMessage: "绑定已变更，请重新加载" });
      }
    }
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
