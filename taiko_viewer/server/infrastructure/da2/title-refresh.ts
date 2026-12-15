import { createConnection } from 'node:net';

let checking: Promise<void> | undefined;
let nextAttempt = 0;

/** The center owns upstream credentials, validation and atomic PG publication. */
export async function checkOfficialTitles(): Promise<void> {
  const path = process.env.TAIKO_TITLE_REFRESH_SOCKET;
  if (!path) return;
  if (checking) return checking;
  if (Date.now() < nextAttempt) return;
  nextAttempt = Date.now() + 300_000;
  checking = new Promise<void>((resolve, reject) => {
    const socket = createConnection(path);
    socket.setTimeout(29_000, () => socket.destroy(new Error('Title refresh timeout')));
    socket.once('error', reject);
    socket.resume();
    socket.once('end', resolve);
  }).catch(() => {
    console.warn('Title check unavailable, using the last confirmed PG catalog');
  }).finally(() => { checking = undefined; });
  return checking;
}
