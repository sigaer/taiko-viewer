import archiver from "archiver";
import { createHash } from "node:crypto";
import { buffer } from "node:stream/consumers";

export type ZipPart = { name: string; data: Buffer; modified: Date };

const COMPRESSED_AUDIO = /\.(?:ogg|opus|mp3|m4a|aac)$/i;

/** Already compressed audio gains about 0.5% from deflate, so the original bundle stores it as is. */
export const isCompressedAudio = (name: string) => COMPRESSED_AUDIO.test(name);

/** Buffered entries carry their size and CRC in the local header, which streaming unzip readers need for stored data. */
export async function zipStoredBundle(chart: ZipPart, audio: ZipPart): Promise<Buffer> {
  const archive = archiver("zip", { zlib: { level: 9 } });
  const collected = buffer(archive);
  archive.append(chart.data, { name: chart.name, date: chart.modified });
  archive.append(audio.data, { name: audio.name, date: audio.modified, store: true });
  await Promise.all([archive.finalize(), collected]);
  return collected;
}

export const bundleEtag = (parts: Array<{ name: string; size: number; mtimeMs: number }>) =>
  `"tja-${createHash("sha256")
    .update(JSON.stringify(parts.map(({ name, size, mtimeMs }) => [name, size, Math.floor(mtimeMs)])))
    .digest("hex")
    .slice(0, 24)}"`;
