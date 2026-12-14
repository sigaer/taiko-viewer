import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync, statSync } from 'node:fs';

export function acceptanceTarget() {
  const env = process.env;
  const host = '/run/taiko-da2-pg';
  const port = 55432;
  const writing = env.TAIKO_DA2_WRITE_TRIAL !== undefined;
  const browser = env.TAIKO_DA2_WRITE_TRIAL === 'wave5';
  const trialRun = browser ? 'b19487b5-992e-466c-8851-c7fab839db21' : 'e417d258-bd3e-47da-8b61-2bb15e43e03b';
  if (writing && ((!browser && env.TAIKO_DA2_WRITE_TRIAL !== 'wave4') || env.TAIKO_DA2_MODE !== 'production'
      || env.TAIKO_DA2_RUN_ID !== trialRun || env.NITRO_HOST !== '127.0.0.1'))
    throw Error('Invalid write trial');
  const database = browser ? 'taiko_da2_wave5' : writing ? 'taiko_da2_wave4' : 'taiko_da2';
  const pin = env.TAIKO_DA2_SYSTEM_ID;
  const run = env.TAIKO_DA2_RUN_ID || '';
  if (
    (env.TAIKO_DA2_MODE === 'production'
      ? !pin || !/^[0-9]{1,20}$/.test(pin)
      : env.TAIKO_DA2_MODE !== 'acceptance' || pin !== undefined) ||
    env.TAIKO_DA2_SERVICE !== 'viewer' ||
    env.NODE_ENV !== 'production' ||
    Object.keys(env).some((k) => /^(DA2_TEST_|TAIKO_DB_|PG|TAIKO_ALLOW_TEST_DB_MUTATION$)/.test(k)) ||
    !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(run) ||
    realpathSync(host) !== host ||
    (statSync(host).mode & 0o007) !== 0 ||
    !statSync(host + '/.s.PGSQL.' + port).isSocket()
  )
    throw Error('Invalid DA2 acceptance environment');
  return { host, port, database, run, pin, key: JSON.stringify([host, port, database, run, pin]), acceptance: true };
}

export async function viewerCredential() {
  const root = process.env.CREDENTIALS_DIRECTORY || '';
  if (!root || realpathSync(root) !== root || (statSync(root).mode & 0o077) !== 0)
    throw Error('Invalid private credential directory');
  const fd = openSync(root + '/da2-viewer', constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      info.uid !== process.geteuid?.() ||
      info.size > 4096 ||
      (info.mode & 0o077) !== 0
    )
      throw Error('Unsafe credential');
    const secret = readFileSync(fd, 'utf8').replace(/\n$/, '');
    if (!/^[!-~]{32,4096}$/.test(secret)) throw Error('Invalid credential');
    return secret;
  } finally {
    closeSync(fd);
  }
}

// The maintenance process may check repositories but cannot recover or schedule background writes.
export function holdBackgroundWork() {
  if (process.env.TAIKO_DA2_MODE === undefined) return false;
  acceptanceTarget();
  if (process.env.NITRO_HOST !== '127.0.0.1') throw Error('DA2 acceptance requires loopback');
  return true;
}
