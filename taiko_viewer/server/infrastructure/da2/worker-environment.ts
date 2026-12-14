import { requireTarget } from './connection.ts';

/** Children only receive the pinned socket and run. No inherited secrets or application roots. */
export function isolatedWorker() {
  requireTarget();
  if (process.env.TAIKO_DA2_MODE !== undefined) throw Error('Local mutation worker disabled during maintenance');
  const { DA2_TEST_DB, DA2_TEST_PORT, DA2_TEST_SOCKET, TAIKO_ALLOW_TEST_DB_MUTATION, TAIKO_DA2_RUN_ID } =
    process.env;
  const root = DA2_TEST_SOCKET + '/viewer-' + TAIKO_DA2_RUN_ID;
  const env = {
    DA2_TEST_DB,
    DA2_TEST_PORT,
    DA2_TEST_SOCKET,
    TAIKO_ALLOW_TEST_DB_MUTATION,
    TAIKO_DA2_RUN_ID,
    TZ: 'Asia/Shanghai',
    TAIKO_RUNTIME_ENV_FILE: '/nonexistent',
    TAIKO_CENTER_ROOT: root,
    TAIKO_USERDATA_DIR: root + '/userdata',
  };
  return { env, cwd: DA2_TEST_SOCKET! };
}
