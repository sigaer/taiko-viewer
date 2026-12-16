import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';

export type FileInfo = {
  filename: string;
  size: number;
  sha256: string;
  updatedAt: string;
};

const cache = new Map<string, { stamp: string; info: FileInfo }>();

async function checksum(path: string, stamp: string) {
  // Written by build_open_resource_archives.sh. Reject stale metadata even
  // when a publisher replaces an archive with the same size and mtime.
  try {
    const record = await readFile(path + '.sha256', 'utf8');
    const hash = record.slice(stamp.length + 1).trimEnd();
    if (record.startsWith(stamp + ' ') && /^[a-f0-9]{64}$/.test(hash)) return hash;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(path, { highWaterMark: 1024 * 1024 })) hash.update(chunk);
  return hash.digest('hex');
}

export async function getFileInfo(path: string): Promise<FileInfo> {
  const file = await stat(path, { bigint: true });
  const stamp = `${file.dev}:${file.ino}:${file.size}:${file.mtimeNs}:${file.ctimeNs}`;
  const cached = cache.get(path);
  if (cached?.stamp === stamp) return cached.info;
  const info = {
    filename: basename(path),
    size: Number(file.size),
    sha256: await checksum(path, stamp),
    updatedAt: file.mtime.toISOString()
  };
  cache.set(path, { stamp, info });
  return info;
}
