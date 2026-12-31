import { accountRegion, arcadeRegion, regionalLevel } from "../../../utils/arcadeRegion.ts";
import { findCatalogSong, getScoreChart, getImportCatalog, resolveCatalogSongId } from "../../services/content/songs";
import { withWriteOwner } from "../../infrastructure/da2/account-channel";
import { currentScoreScope } from "../../services/taiko-domain/publication";
import { currentSongs } from "../../services/account/profile-source.ts";
import { assertBindingIdentity } from "../../internal/account/binding-identity.ts";
import type { BindingRow } from "../../internal/account/binding-read";

function editScores<T>(binding: BindingRow, credential: string, task: () => Promise<T>) {
  return withWriteOwner(binding, credential, () => withUserdataWriteLock(binding.taiko_id, task));
}

// Only called after the writer has verified the owner and admitted the
// source. Manual accounts already have an initial document at creation.
function readForEntry(binding: BindingRow) {
  const id = binding.taiko_id;
  return readUserdata(id, binding.source === "manual" ? undefined : {
    profile: { userid: id }, songs: [], _meta: { source: "web-account", source_account: id, full: true }
  });
}

async function lockEditedCharts(id: string, charts: number[][]) {
  const lease = currentScoreScope(id)?.lease;
  if (!lease?.lockCharts) throw createError({statusCode:503,statusMessage:"成绩服务暂不可用"});
  await lease.lockCharts(charts);
}
import { combineImport, editScore, scoreIdentity, scoreValues } from "../../internal/account/score-edit.ts";
import { setSongLock } from "../../infrastructure/da2/song-locks.ts";
import { mergeHirobaProfile } from '../../internal/account/hiroba-profile.ts';
import { browserImport, browserScore, mergeBrowserScore } from '../../internal/account/hiroba-browser-import.ts';
import { createError } from "h3";
import { hasLegacyScoreEvidence } from "@sakura-taiko/contract";
import {
  type EditableSongFields,
  type SongMeta,
  type UserdataSong,
  formatLocalTimestamp,
  getCurrentBindingRow,
  getLockMap,
  getSongCatalog,
  readUserdata,
  rebuildUserdataAchievement,
  sanitizeBinding,
  toSongRow,
  withUserdataWriteLock,
  writeUserdataWithHistory
} from "../../internal/account/shared";

export const hasEffectiveScoreRecord = hasLegacyScoreEvidence;

const assertCatalogChartExists = (meta: SongMeta | undefined, level: number, source: string) => {
  if (!meta) return;
  // Historical scores can refer to a removed chart. Accept any known course,
  // including charts documented only in the Hiroba catalogue.
  if (source === "hiroba" && Number(regionalLevel(meta, level, "jp")) > 0) return;
  const levelValue = meta[`level_${level}` as keyof SongMeta];
  if (levelValue === undefined || levelValue === null || String(levelValue).trim() === "") {
    throw createError({ statusCode: 400, statusMessage: "该歌曲未收录所选难度" });
  }
};

export const listAccountSongs = async (
  userId: number,
  query: { keyword?: unknown; level?: unknown; page?: unknown; pageSize?: unknown; scoreOnly?: unknown; region?: unknown }
) => {
  const binding = await getCurrentBindingRow(userId);
  if (!binding) {
    throw createError({ statusCode: 400, statusMessage: "请先绑定鼓众 ID" });
  }

  const [userdata, catalog, lockedKeys] = await Promise.all([
    currentSongs(binding.taiko_id), getSongCatalog(),
    binding.source === "manual" ? new Set<string>() : getLockMap(userId, binding.taiko_id)
  ]);
  assertBindingIdentity(binding, await getCurrentBindingRow(userId));
  const keyword = String(query.keyword || "").trim().toLowerCase();
  const levelFilter = Number(query.level || 0);
  const page = Math.max(1, Number(query.page || 1));
  const pageSize = Math.min(100, Math.max(10, Number(query.pageSize || 25)));
  const scoreOnly = query.scoreOnly === true || String(query.scoreOnly || "") === "1";

  const region = accountRegion(binding.source, arcadeRegion(query.region));
  const rows = (userdata.songs || [])
    .filter((song) => !scoreOnly || hasEffectiveScoreRecord(song))
    .map((song) => toSongRow(song, catalog.map.get(Number(song.song_no)), lockedKeys, region));
  const filtered = rows.filter((row) => {
    if (levelFilter > 0 && row.level !== levelFilter) return false;
    if (!keyword) return true;
    return (
      row.title.toLowerCase().includes(keyword) ||
      row.titleJp.toLowerCase().includes(keyword) ||
      String(row.songNo).includes(keyword) ||
      catalog.map.get(Number(keyword))?.id === row.songNo
    );
  });
  filtered.sort((a, b) => {
    const timeA = new Date(a.updateDatetime || 0).getTime();
    const timeB = new Date(b.updateDatetime || 0).getTime();
    if (timeA !== timeB) return timeB - timeA;
    return b.highScore - a.highScore;
  });

  const start = (page - 1) * pageSize;
  return {
    currentBinding: sanitizeBinding(binding),
    total: filtered.length,
    page,
    pageSize,
    items: filtered.slice(start, start + pageSize)
  };
};

export const getAccountSongScores = async (userId: number, songNoInput: unknown) => {
  const songNo = Number(songNoInput || 0);
  if (!Number.isInteger(songNo) || songNo <= 0) {
    throw createError({ statusCode: 400, statusMessage: "歌曲 ID 无效" });
  }

  const binding = await getCurrentBindingRow(userId);
  if (!binding) {
    throw createError({ statusCode: 400, statusMessage: "请先绑定鼓众 ID" });
  }

  const [userdata, songMeta, lockedKeys] = await Promise.all([
    currentSongs(binding.taiko_id, songNo), findCatalogSong(songNo),
    binding.source === "manual" ? new Set<string>() : getLockMap(userId, binding.taiko_id)
  ]);
  assertBindingIdentity(binding, await getCurrentBindingRow(userId));
  const meta = songMeta ?? undefined;
  const items = userdata.songs
    .filter((song) => Number(song.song_no) === userdata.songNo)
    .map((song) => toSongRow(song, meta, lockedKeys, accountRegion(binding.source)))
    .sort((a, b) => a.level - b.level);

  return { items };
};

// A second tab may have selected another binding while the editor was open.
// The worker proves the same binding again under the write lock.
async function scoreBinding(userId: number, expected?: string) {
  const binding = await getCurrentBindingRow(userId);
  if (expected !== undefined && String(binding?.id) !== expected) {
    throw createError({ statusCode: 409, statusMessage: "绑定已变更，请重新加载" });
  }
  return binding;
}

export const updateAccountSong = async (
  userId: number,
  payload: { songNo: unknown; level: unknown; values: EditableSongFields }, credential = "", expectedBinding?: string
) => {
  const binding = await scoreBinding(userId, expectedBinding);
  if (!binding) {
    throw createError({ statusCode: 400, statusMessage: "请先绑定鼓众 ID" });
  }

  const { songNo: inputId, level } = scoreIdentity(payload.songNo, payload.level);
  const { songNo, meta, notes } = await getScoreChart(inputId, level);
  const sanitized = scoreValues(payload.values);

  return editScores(binding, credential, async () => {
    assertBindingIdentity(binding, await getCurrentBindingRow(userId));
    const userdata = await readUserdata(binding.taiko_id);
    const songs = (userdata.songs ||= []);
    const target = songs.find((item) => Number(item.song_no) === songNo && Number(item.level) === level);
    if (!target) {
      throw createError({ statusCode: 404, statusMessage: "未找到该谱面记录" });
    }

    const manual = binding.source === "manual";
    if (editScore(target, sanitized, formatLocalTimestamp(), { override: !manual, notes })) {
      if (manual) rebuildUserdataAchievement(userdata);
      await writeUserdataWithHistory(binding.taiko_id, userdata, manual ? "manual-score" : "web-account");
    }

    const lockedKeys = await getLockMap(userId, binding.taiko_id);
    return toSongRow(target, meta, lockedKeys, accountRegion(binding.source));
  });
};

export const createAccountSong = async (
  userId: number,
  payload: {
    songNo: unknown;
    level: unknown;
    values: EditableSongFields;
    title?: unknown;
    titleJp?: unknown;
  }, credential = "", expectedBinding?: string
) => {
  const binding = await scoreBinding(userId, expectedBinding);
  if (!binding) {
    throw createError({ statusCode: 400, statusMessage: "请先绑定鼓众 ID" });
  }

  const { songNo: inputId, level } = scoreIdentity(payload.songNo, payload.level);
  const { songNo, meta, notes } = await getScoreChart(inputId, level);
  const customTitle = String(payload.title || "").trim();
  const customTitleJp = String(payload.titleJp || "").trim();
  const sanitized = scoreValues(payload.values);

  return editScores(binding, credential, async () => {
    assertBindingIdentity(binding, await getCurrentBindingRow(userId));
    const userdata = await readForEntry(binding);
    const songs = (userdata.songs ||= []);
    const exists = songs.some((item) => Number(item.song_no) === songNo && Number(item.level) === level);
    if (exists) {
      throw createError({ statusCode: 409, statusMessage: "该谱面记录已存在，请直接编辑现有成绩" });
    }

    assertCatalogChartExists(meta, level, binding.source);
    if (!meta && !customTitle) {
      throw createError({ statusCode: 400, statusMessage: "未收录曲目请至少填写一个曲名" });
    }

    const newSong: UserdataSong = { song_no: songNo, level, option_flg: [1, 0, 0, "00"], highscore_mode: 0 };
    if (!meta) {
      newSong.song_name = customTitle;
      if (customTitleJp) {
        newSong.song_name_jp = customTitleJp;
      }
    }

    editScore(newSong, sanitized, formatLocalTimestamp(), { created: true, override: binding.source !== "manual", notes });
    if (binding.source !== "manual") await lockEditedCharts(binding.taiko_id, [[songNo, level]]);
    songs.push(newSong);
    if (binding.source === "manual") rebuildUserdataAchievement(userdata);
    await writeUserdataWithHistory(
      binding.taiko_id,
      userdata,
      binding.source === "manual" ? "manual-score" : "web-account"
    );

    const lockedKeys = await getLockMap(userId, binding.taiko_id);
    if (binding.source !== "manual") lockedKeys.add(`${songNo}:${level}`);
    return toSongRow(newSong, meta, lockedKeys, accountRegion(binding.source));
  });
};

/** Import the scoreInfo payload produced by userdata/songscore.json. */
export const importAccountSongs = async (userId: number, payload: unknown, credential = "", expectedBinding?: string) => {
  const binding = await scoreBinding(userId, expectedBinding);
  if (!binding) throw createError({ statusCode: 400, statusMessage: "请先绑定鼓众 ID" });

  const browser = browserImport(payload, binding);
  const root = payload && typeof payload === "object" ? payload as Record<string, any> : {};
  const data = root.data && typeof root.data === "object" ? root.data : root;
  const rawItems = browser ? browser.songs : Array.isArray(data.scoreInfo) ? data.scoreInfo : Array.isArray(data.songs) ? data.songs : Array.isArray(payload) ? payload : [];
  if (!rawItems.length && !browser) throw createError({ statusCode: 400, statusMessage: "未找到 scoreInfo 成绩记录" });
  if (rawItems.length > 20000) throw createError({ statusCode: 413, statusMessage: "成绩记录过多，单次最多导入 20000 条" });

  const catalog = await getImportCatalog();
  const normalized = new Map<string, { songNo: number; level: number; values: Partial<UserdataSong>; title: string; titleJp: string }>();
  let skipped = 0;
  for (const item of rawItems) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      if (browser) throw createError({ statusCode: 400, statusMessage: '导出文件包含无效成绩记录' });
      skipped++; continue;
    }
    const id = Number(item?.song_no ?? item?.songNo);
    const songNo = Number(catalog.map.get(id)?.id ?? id);
    const level = Number(item?.level);
    if (browser && (!Number.isSafeInteger(item.song_no) || !Number.isInteger(item.level)
        || !browser.scope.levels.includes(level))) throw createError({ statusCode: 400, statusMessage: '导出谱面与采集范围不一致' });
    if (!Number.isSafeInteger(songNo) || songNo <= 0 || !Number.isInteger(level) || level < 1 || level > 5) {
      skipped++;
      continue;
    }
    if (browser && !catalog.map.has(songNo)) { skipped++; continue; }
    if (browser) assertCatalogChartExists(catalog.map.get(songNo), level, binding.source);
    const values = browser ? browserScore(item) : scoreValues(item, true);
    if (!Object.keys(values).length) {
      skipped++;
      continue;
    }
    const key = String(songNo) + ":" + level;
    const previous = normalized.get(key);
    normalized.set(key, {
      songNo, level, values: previous ? (browser ? mergeBrowserScore(previous.values, values, formatLocalTimestamp(new Date(browser.exportedAt))) : combineImport(previous.values, values)) : values,
      title: String(item.song_name || item.song_detail?.song_name || previous?.title || "").trim(),
      titleJp: String(item.song_name_jp || item.song_detail?.song_name_jp || previous?.titleJp || "").trim()
    });
  }
  if (!normalized.size && !browser) throw createError({ statusCode: 400, statusMessage: "没有可导入的有效成绩记录" });

  return editScores(binding, credential, async () => {
    assertBindingIdentity(binding, await getCurrentBindingRow(userId));
    const userdata = await readForEntry(binding);
    if (browser && String(userdata.profile?.userid || binding.taiko_id) !== browser.taikoNo)
      throw createError({ statusCode: 409, statusMessage: '当前成绩档案的太鼓番不一致，请刷新后重试' });
    const lockedKeys = browser ? await getLockMap(userId, binding.taiko_id) : new Set<string>();
    const songs = (userdata.songs ||= []);
    const byChart = new Map(songs.map(song => [String(song.song_no) + ":" + song.level, song]));
    const stamp = formatLocalTimestamp();
    const manual = binding.source === "manual";
    const changed: number[][] = [];
    let created = 0;
    let updated = 0;
    let locked = 0;
    for (const [key, entry] of normalized) {
      const { songNo, level, values } = entry;
      const existing = byChart.get(key);
      if (browser && (lockedKeys.has(key) || existing?._manual_override === true)) { locked++; continue; }
      const song: UserdataSong = existing || { song_no: songNo, level };
      if (browser) {
        const merged = mergeBrowserScore(song, values, formatLocalTimestamp(new Date(browser.exportedAt)));
        if (JSON.stringify(merged) === JSON.stringify(song)) continue;
        // Run the existing chart/judgment checks on a copy before accepting it.
        const check = { song_no: songNo, level } as UserdataSong;
        editScore(check, merged, stamp, { created: true, notes: catalog.notes(songNo, level) });
        Object.assign(song, merged);
        for (const field of ['good_cnt', 'ok_cnt', 'ng_cnt', 'pound_cnt', 'combo_cnt', 'option_flg', 'tone_flg', 'highscore_mode'] as const)
          if (!(field in merged)) delete song[field];
        song.update_datetime = stamp;
      } else if (!editScore(song, values, stamp, {
        created: !existing, override: !manual, imported: true, notes: catalog.notes(songNo, level)
      })) continue;
      if (existing) {
        updated++;
      } else {
        if (!catalog.map.has(songNo)) {
          if (entry.title) song.song_name = entry.title;
          if (entry.titleJp) song.song_name_jp = entry.titleJp;
        }
        songs.push(song);
        created++;
      }
      changed.push([songNo, level]);
    }
    const profileUpdated = browser && await mergeHirobaProfile(userdata, browser);
    if (changed.length || profileUpdated) {
      if (changed.length && (manual || browser)) rebuildUserdataAchievement(userdata);
      if (!manual && !browser) await lockEditedCharts(binding.taiko_id, changed);
      await writeUserdataWithHistory(binding.taiko_id, userdata, browser ? 'web-hiroba-import' : "web-score-import");
    }
    return { ok: true, total: normalized.size, created, updated, skipped,
      unchanged: normalized.size - changed.length - locked, locked, duplicates: rawItems.length - skipped - normalized.size,
      taikoId: binding.taiko_id };
  });
};

export const setAccountSongLock = async (
  userId: number,
  payload: { songNo: unknown; level: unknown; locked: unknown }, expectedBinding?: string
) => {
  const binding = await scoreBinding(userId, expectedBinding);
  if (!binding) {
    throw createError({ statusCode: 400, statusMessage: "请先绑定鼓众 ID" });
  }
  const { songNo: inputId, level } = scoreIdentity(payload.songNo, payload.level);
  const songNo = await resolveCatalogSongId(inputId);
  if (binding.source === "manual") {
    throw createError({ statusCode: 400, statusMessage: "手动账号不会被外部同步覆盖，无需设置谱面锁" });
  }
  const locked = Boolean(payload.locked);
  return setSongLock(userId, binding, songNo, level, locked);
};
