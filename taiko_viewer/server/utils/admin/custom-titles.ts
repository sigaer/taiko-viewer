import {changeTitle, type BotTitleCreator} from '../../infrastructure/da2/title-admin.ts';
import { createError } from "h3";
import {
  CUSTOM_TITLE_MAX_LENGTH,
  getOfficialTitleKeys,
  normalizeCustomTitleKey,
  normalizeCustomTitleName,
  readAllCustomTitleRows,
  type CustomTitleRow
} from "~/server/utils/custom-titles";
import { exportAdminSongs } from "./songs";

const LEVEL_LABELS: Record<number, string> = { 1: "梅", 2: "竹", 3: "松", 4: "表", 5: "里" };
const ACHIEVEMENT_LABELS = {
  clear: "过关",
  full_combo: "全连",
  all_perfect: "全良"
} as const;
const ACHIEVEMENT_STYLES = {
  clear: "silver",
  full_combo: "gold",
  all_perfect: "rainbow"
} as const;
type AchievementType = keyof typeof ACHIEVEMENT_LABELS;

const normalizeLevel = (value: unknown) => {
  const level = Number(value);
  if (!Number.isInteger(level) || level < 1 || level > 5) {
    throw createError({ statusCode: 400, statusMessage: "难度必须是 level 1–5" });
  }
  return level;
};

const normalizeSongId = (value: unknown) => {
  const songId = Number(value);
  if (!Number.isInteger(songId) || songId <= 0) {
    throw createError({ statusCode: 400, statusMessage: "歌曲 ID 无效" });
  }
  return songId;
};

const normalizeAchievement = (value: unknown): AchievementType => {
  const achievement = String(value || "full_combo").trim() as AchievementType;
  if (!Object.hasOwn(ACHIEVEMENT_LABELS, achievement)) {
    throw createError({ statusCode: 400, statusMessage: "成就必须是过关、全连或全良" });
  }
  return achievement;
};

const validateTitleName = async (value: unknown, currentId?: number, bot = false) => {
  const titleName = normalizeCustomTitleName(value);
  const titleKey = normalizeCustomTitleKey(titleName);
  if (!titleName) {
    throw createError({ statusCode: 400, statusMessage: "请输入称号名" });
  }
  if (/\p{C}/u.test(titleName)) {
    throw createError({ statusCode: 400, statusMessage: "称号名不能包含控制字符" });
  }
  if ([...titleName].length > CUSTOM_TITLE_MAX_LENGTH) {
    throw createError({ statusCode: 400, statusMessage: `称号名最多 ${CUSTOM_TITLE_MAX_LENGTH} 个字符` });
  }
  if ((await getOfficialTitleKeys()).has(titleKey)) {
    throw createError({ statusCode: 409, statusMessage: bot ? "该称号名已存在于既有称号中，请换一个名字。" : "该名称已存在于既有称号中" });
  }
  // The Bot checks cooldown before reporting a duplicate. The database enforces uniqueness.
  if (bot) return { titleName, titleKey };
  const rows = await readAllCustomTitleRows();
  if (rows.some((row) => row.title_key === titleKey && Number(row.id) !== Number(currentId || 0))) {
    throw createError({ statusCode: 409, statusMessage: "该自定义称号已存在" });
  }
  return { titleName, titleKey };
};

const validateSong = (songs: Awaited<ReturnType<typeof exportAdminSongs>>, songId: number, level: number) => {
  const song = songs.find((item) => Number(item.id) === songId);
  if (!song) {
    throw createError({ statusCode: 404, statusMessage: "歌曲不存在" });
  }
  const chartValue = (song as Record<string, unknown>)[`level_${level}`];
  if (chartValue === undefined || chartValue === null || String(chartValue).trim() === "" || String(chartValue).trim() === "-") {
    throw createError({ statusCode: 400, statusMessage: `该歌曲没有${LEVEL_LABELS[level]}谱` });
  }
  return song;
};

const publicRecord = (row: CustomTitleRow, song: Record<string, any> | null, officialConflict = false) => ({
  id: Number(row.id),
  titleName: row.title_name,
  songId: Number(row.song_id),
  difficultyLevel: Number(row.difficulty_level),
  difficultyLabel: LEVEL_LABELS[Number(row.difficulty_level)] || String(row.difficulty_level),
  achievementType: normalizeAchievement(row.achievement_type),
  achievementLabel: ACHIEVEMENT_LABELS[normalizeAchievement(row.achievement_type)],
  plateStyle: ACHIEVEMENT_STYLES[normalizeAchievement(row.achievement_type)],
  creatorType: row.creator_type,
  creatorId: row.creator_id,
  creatorName: row.creator_name,
  source: row.source,
  groupId: row.group_id || "",
  groupName: row.group_name || "",
  createdAt: String(row.created_at || ""),
  updatedAt: String(row.updated_at || ""),
  officialConflict,
  song: song
    ? {
        id: Number(song.id),
        songName: String(song.song_name || ""),
        songNameJp: String(song.song_name_jp || ""),
        chartLevel: String(song[`level_${Number(row.difficulty_level)}`] || "")
      }
    : null
});

export const listAdminCustomTitles = async (query: {
  keyword?: unknown;
  level?: unknown;
  achievement?: unknown;
  page?: unknown;
  pageSize?: unknown;
}) => {
  const page = Math.max(1, Number(query.page || 1));
  const pageSize = Math.min(100, Math.max(10, Number(query.pageSize || 20)));
  const keyword = String(query.keyword || "").trim().toLocaleLowerCase();
  const level = query.level === undefined || query.level === null || query.level === "" ? null : normalizeLevel(query.level);
  const achievement = query.achievement === undefined || query.achievement === null || query.achievement === ""
    ? null
    : normalizeAchievement(query.achievement);
  const [rows, songs, officialKeys] = await Promise.all([
    readAllCustomTitleRows(),
    exportAdminSongs(),
    getOfficialTitleKeys()
  ]);
  const songMap = new Map(songs.map((song) => [Number(song.id), song]));
  const items = rows
    .map((row) => publicRecord(row, songMap.get(Number(row.song_id)) || null, officialKeys.has(row.title_key)))
    .filter((item) => {
      if (level !== null && item.difficultyLevel !== level) return false;
      if (achievement !== null && item.achievementType !== achievement) return false;
      if (!keyword) return true;
      return [
        item.titleName,
        String(item.songId),
        item.song?.songName,
        item.song?.songNameJp,
        item.creatorName,
        item.creatorId,
        item.groupName
      ]
        .filter(Boolean)
        .some((value) => String(value).toLocaleLowerCase().includes(keyword));
    })
    .sort((a, b) => b.id - a.id);
  const start = (page - 1) * pageSize;
  return { total: items.length, page, pageSize, items: items.slice(start, start + pageSize) };
};

export async function createBotCustomTitle(actor: BotTitleCreator, payload: Record<string, unknown>) {
  const songId = normalizeSongId(payload.songId);
  const level = normalizeLevel(payload.difficultyLevel);
  const achievement = normalizeAchievement(payload.achievementType);
  const [{ titleName, titleKey }, song] = await Promise.all([
    validateTitleName(payload.titleName, undefined, true),
    exportAdminSongs().then(songs => validateSong(songs, songId, level))
  ]);
  await changeTitle(actor, {action:'create', fields:{titleName,titleKey,songId,level,achievement}}, row => {
    const record = row;
    return {
      id: Number(record.id), title_name: record.title_name, song_id: songId, song_title: song.song_name,
      difficulty_level: level, difficulty: LEVEL_LABELS[level], achievement_type: achievement,
      achievement: ACHIEVEMENT_LABELS[achievement], plate_style: ACHIEVEMENT_STYLES[achievement],
      creator_type: record.creator_type, creator_id: record.creator_id, creator_name: record.creator_name,
      source: record.source, group_id: record.group_id, group_name: record.group_name,
      created_at: record.created_at, updated_at: record.updated_at
    };
  });
  return { ok: true };
}

export const createAdminCustomTitle = async (
  actor: { id: number; username: string },
  payload: Record<string, unknown>
) => {
  const songId = normalizeSongId(payload.songId);
  const level = normalizeLevel(payload.level);
  const achievement = normalizeAchievement(payload.achievement);
  const [{ titleName, titleKey }, song] = await Promise.all([
    validateTitleName(payload.titleName),
    exportAdminSongs().then(songs => validateSong(songs, songId, level))
  ]);
  return changeTitle(actor,{action:'create',fields:{titleName,titleKey,songId,level,achievement}},
    row=>publicRecord(row,song));
};

export const updateAdminCustomTitle = async (
  actor: { id: number; username: string },
  payload: Record<string, unknown>
) => {
  const id = Number(payload.id);
  if (!Number.isInteger(id) || id <= 0) {
    throw createError({ statusCode: 400, statusMessage: "称号 ID 无效" });
  }
  const songId = normalizeSongId(payload.songId);
  const level = normalizeLevel(payload.level);
  const achievement = normalizeAchievement(payload.achievement);
  const [{ titleName, titleKey }, songs] = await Promise.all([
    validateTitleName(payload.titleName, id),
    exportAdminSongs()
  ]);
  validateSong(songs, songId, level);
  const songMap = new Map(songs.map((item) => [Number(item.id), item]));
  return changeTitle(actor,{action:'update',id,fields:{titleName,titleKey,songId,level,achievement}},
    row=>publicRecord(row,songMap.get(Number(row.song_id)) ?? null));
};

export const deleteAdminCustomTitle = async (
  actor: { id: number; username: string },
  payload: Record<string, unknown>
) => {
  const id = Number(payload.id);
  if (!Number.isInteger(id) || id <= 0) {
    throw createError({ statusCode: 400, statusMessage: "称号 ID 无效" });
  }
  const songs = await exportAdminSongs();
  const songMap = new Map(songs.map((item) => [Number(item.id), item]));
  return changeTitle(actor,{action:'delete',id},
    row=>publicRecord(row,songMap.get(Number(row.song_id)) ?? null));
};
