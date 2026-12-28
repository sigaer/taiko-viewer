import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { createError } from 'h3';

const lifetimeMs = 7 * 24 * 60 * 60 * 1000;
const missing = () => createError({ statusCode: 404, message: '附件不存在或已过期' });

// The operator installs a ZIP outside the web root. Both keys come from
// authenticated records. Never use a filename supplied by the requester.
export async function openTicketAttachment(ticketId: number, ownerId: number,
  directory = '/var/lib/taiko-viewer-support') {
  if (![ticketId, ownerId].every(n => Number.isSafeInteger(n) && n > 0)) throw missing();
  const path = join(directory, ticketId + '-' + ownerId + '.zip');
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    .catch(() => { throw missing(); });
  try {
    const info = await file.stat();
    const age = Date.now() - info.mtimeMs;
    if (!info.isFile() || info.size === 0 || age < 0 || age >= lifetimeMs) throw missing();
    return { file, size: info.size };
  } catch (error) {
    await file.close();
    throw error;
  }
}
