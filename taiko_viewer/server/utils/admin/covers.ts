import {preserveCover} from '../../infrastructure/da2/admin-catalog.ts';
import {postgresMode} from '../../infrastructure/da2/connection.ts';
import { access, readFile, readdir, unlink } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { createError } from "h3";
import { buildSongCoverPath } from "~/utils/songCover";
import { createAdminBackupSnapshot } from "./backup";
import { recordCommittedAdminAction } from "./audit";
import {
  buildCoverDerivativeKeys,
  coverObjectExists,
  deleteCoverObject,
  uploadCoverObjects,
  type CoverDerivative
} from "./cover-storage";
import { getAdminManagedPaths, writeFileAtomic } from "./shared";
import { exportAdminSongs, invalidateAdminSongCache } from "./songs";

const normalizeText = (value: unknown) => String(value || "").trim();

const toSongId = (value: unknown) => {
  const parsed = Number(value || 0);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw createError({ statusCode: 400, statusMessage: "歌曲 ID 无效" });
  }
  return parsed;
};

const getCoverFilePath = (songId: number) => join(getAdminManagedPaths().coverDir, `${songId}.png`);

const getCoverPublicUrl = (songId: number) => {
  return buildSongCoverPath(songId);
};

export const createCoverDerivatives = async (songId: number, input: Buffer): Promise<CoverDerivative[]> => {
  const keys = buildCoverDerivativeKeys(songId);
  const original = await sharp(input).resize(400, 400, { fit: "cover" }).png().toBuffer();
  const thumbnails = await Promise.all(keys.thumbnails.map(async ({ size, objectKey }) => ({
    objectKey,
    contentType: "image/webp" as const,
    buffer: await sharp(original).resize(size, size, { fit: "cover" }).webp({ quality: 78 }).toBuffer()
  })));
  return [
    { objectKey: keys.original, contentType: "image/png", buffer: original },
    ...thumbnails
  ];
};

const ensureSongExists = async (songId: number) => {
  const songs = await exportAdminSongs();
  const song = songs.find((item) => Number(item.id) === songId);
  if (!song) {
    throw createError({ statusCode: 404, statusMessage: "歌曲不存在" });
  }
  return song;
};

const coverFileExists = async (songId: number) => {
  try {
    await access(getCoverFilePath(songId), fsConstants.R_OK);
    return true;
  } catch {
    return false;
  }
};

export const listAdminCovers = async (query: {
  keyword?: unknown;
  hasCover?: unknown;
  page?: unknown;
  pageSize?: unknown;
}) => {
  const page = Math.max(1, Number(query.page || 1));
  const pageSize = Math.min(100, Math.max(10, Number(query.pageSize || 20)));
  const keyword = normalizeText(query.keyword).toLowerCase();
  const hasCoverFilter =
    query.hasCover === undefined || query.hasCover === null || query.hasCover === ""
      ? null
      : String(query.hasCover) === "1";
  const [songs, coverNames] = await Promise.all([
    exportAdminSongs(),
    readdir(getAdminManagedPaths().coverDir)
  ]);
  const coverSet = new Set(
    coverNames
      .filter((name) => /^\d+\.png$/i.test(name))
      .map((name) => Number(name.replace(/\.png$/i, "")))
      .filter((value) => Number.isInteger(value) && value > 0)
  );
  const rows = songs
    .map((song) => ({
      songId: Number(song.id),
      title: song.song_name,
      titleJp: song.song_name_jp,
      type: song.type,
      hasCover: coverSet.has(Number(song.id)),
      coverUrl: coverSet.has(Number(song.id)) ? getCoverPublicUrl(Number(song.id)) : ""
    }))
    .filter((row) => {
      if (hasCoverFilter !== null && row.hasCover !== hasCoverFilter) return false;
      if (!keyword) return true;
      return [row.title, row.titleJp, row.type, String(row.songId)]
        .filter(Boolean)
        .some((value) => String(value || "").toLowerCase().includes(keyword));
    });
  const start = (page - 1) * pageSize;
  return {
    total: rows.length,
    page,
    pageSize,
    items: rows.slice(start, start + pageSize)
  };
};

export const uploadAdminCover = async (input: {
  actor: { id: number; username: string };
  songId: number;
  fileName: string;
  contentType?: string;
  buffer: Buffer;
  replace?: boolean;
}) => {
  const song = await ensureSongExists(input.songId);
  const filePath = getCoverFilePath(input.songId);
  const existed = await coverFileExists(input.songId);
  if (existed && !input.replace) {
    throw createError({ statusCode: 409, statusMessage: "封面已存在，请使用替换模式" });
  }

  if (postgresMode()) await preserveCover(input.actor,input.songId,
    existed?`replace-cover-${input.songId}`:`create-cover-${input.songId}`,existed?await readFile(filePath):null);
  else await createAdminBackupSnapshot({
    category: "mutations",
    label: `cover-${input.songId}`,
    reason: existed ? `replace-cover-${input.songId}` : `create-cover-${input.songId}`,
    actorId: String(input.actor.id),
    actorName: input.actor.username,
    sources: [
      {
        path: filePath,
        optional: true
      }
    ]
  });

  const derivatives = await createCoverDerivatives(input.songId, input.buffer);
  const nextBuffer = derivatives[0].buffer;
  const { objectKeys, cacheTaskId } = await uploadCoverObjects(input.songId, derivatives);
  await writeFileAtomic(filePath, nextBuffer);
  invalidateAdminSongCache();
  await recordCommittedAdminAction({
    actorType: "admin",
    actorId: String(input.actor.id),
    actorName: input.actor.username,
    source: "admin-web",
    targetType: "song-cover",
    targetKey: String(input.songId),
    action: existed ? "update" : "create",
    extra: {
      songId: input.songId,
      songTitle: song.song_name,
      fileName: input.fileName,
      contentType: input.contentType || "",
      objectKeys,
      cacheTaskId
    }
  });
  return {
    songId: input.songId,
    coverUrl: getCoverPublicUrl(input.songId),
    objectKeys
  };
};

export const deleteAdminCover = async (actor: { id: number; username: string }, songIdInput: unknown) => {
  const songId = toSongId(songIdInput);
  const song = await ensureSongExists(songId);
  const filePath = getCoverFilePath(songId);
  const [existed, remoteExisted] = await Promise.all([
    coverFileExists(songId),
    coverObjectExists(songId)
  ]);
  if (!existed && !remoteExisted) {
    throw createError({ statusCode: 404, statusMessage: "封面不存在" });
  }

  if (postgresMode()) await preserveCover(actor,songId,`delete-cover-${songId}`,existed?await readFile(filePath):null);
  else await createAdminBackupSnapshot({
    category: "mutations",
    label: `cover-${songId}`,
    reason: `delete-cover-${songId}`,
    actorId: String(actor.id),
    actorName: actor.username,
    sources: [
      {
        path: filePath,
        optional: true
      }
    ]
  });
  const { cacheTaskId } = await deleteCoverObject(songId);
  if (existed) await unlink(filePath);
  invalidateAdminSongCache();
  await recordCommittedAdminAction({
    actorType: "admin",
    actorId: String(actor.id),
    actorName: actor.username,
    source: "admin-web",
    targetType: "song-cover",
    targetKey: String(songId),
    action: "delete",
    extra: {
      songId,
      songTitle: song.song_name,
      remoteExisted,
      cacheTaskId
    }
  });
  return { ok: true };
};
