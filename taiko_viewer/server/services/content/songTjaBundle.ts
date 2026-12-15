import type { SongCatalogItem } from '../../../types/content';
import { publishedSong } from '../../infrastructure/da2/catalog.ts';
import { constants as fsConstants } from "node:fs";
import { access, readFile, realpath } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";

type SongTjaMatch = {
  tja_path: string;
  rel_path: string;
};

type SongTjaBundleSource = {
  tjaPath: string;
  tjaName: string;
  audioPath: string;
  audioName: string;
};

const ensureReadablePath = async (filePath: string) => {
  await access(filePath, fsConstants.R_OK);
};

// Timeline previews only need the verified chart, even if the audio is unavailable.
async function publishedMatch(song: SongCatalogItem | null) {
  if (!song?.tja_path || !/\.tja$/i.test(song.tja_path) || isAbsolute(song.tja_path)) return null;
  const base = song.resource_source === 'ourtaiko' ? '/run/taiko-public/ourtaiko' : '/run/taiko-public/ese';
  const path = resolve(base, song.tja_path);
  if (isPathOutsideBaseDir(base, path) || await realpath(path).catch(()=>null) !== path) return null;
  return {tja_path:path, rel_path:song.tja_path};
}

export const resolveSongTjaPath = async (songId: number) => (await publishedMatch((await publishedSong(songId)).song))?.tja_path;

const extractWaveField = (content: string) => {
  const normalized = String(content || "").replace(/^\uFEFF/, "");
  const match = normalized.match(/^\s*WAVE\s*:(.+?)\s*$/im);
  return match?.[1]?.trim() || "";
};

const isPathOutsideBaseDir = (baseDir: string, targetPath: string) => {
  const relPath = relative(baseDir, targetPath);
  return relPath === ".." || relPath.startsWith(`..${sep}`) || isAbsolute(relPath);
};

const resolveBundleSourceFromMatch = async (match: SongTjaMatch): Promise<SongTjaBundleSource | null> => {
  try {
    await ensureReadablePath(match.tja_path);
    const content = await readFile(match.tja_path, "utf-8");
    const waveField = extractWaveField(content);
    if (!waveField) {
      return null;
    }

    const tjaDir = resolve(match.tja_path, "..");
    const audioPath = resolve(tjaDir, waveField);
    if (isPathOutsideBaseDir(tjaDir, audioPath)) {
      return null;
    }

    if (await realpath(audioPath) !== audioPath) return null;
    await ensureReadablePath(audioPath);
    return {
      tjaPath: match.tja_path,
      tjaName: basename(match.tja_path),
      audioPath,
      audioName: basename(audioPath)
    };
  } catch {
    return null;
  }
};

export const resolveSongTjaBundleSource = async (songId: number): Promise<SongTjaBundleSource | null> => {
  const match = await publishedMatch((await publishedSong(songId)).song);
  return match ? resolveBundleSourceFromMatch(match) : null;
};

export const getSongTjaBundleUrl = async (song: SongCatalogItem | null) => {
  if (!song) return null;
  try {
    const match = await publishedMatch(song);
    const source = match && await resolveBundleSourceFromMatch(match);
    return source ? `/api/content/songs/${song.id}/tja-package` : null;
  } catch {
    // Download availability must not prevent the song and chart data rendering.
    return null;
  }
};
