import { AsyncLocalStorage } from 'node:async_hooks';
import { acceptanceTarget, viewerCredential } from './acceptance.ts';
import postgres, { type TransactionSql } from 'postgres';
import { realpathSync, statSync } from 'node:fs';

type Domain = 'identity' | 'product' | 'annual' | 'catalog' | 'community' | 'ugc' | 'admin' | 'control';
export type Tx = TransactionSql;
// A Product transaction may consult the read-only Catalog and Identity repositories.
// Dedicated pools prevent a queue of Product writers from starving those lookups.
const connections = new Map<Domain, ReturnType<typeof postgres>>();
let captured: string | undefined;

export function postgresMode() {
  return (
    process.env.TAIKO_DA2_MODE !== undefined || process.env.TAIKO_DA2_RUN_ID !== undefined || captured !== undefined
  );
}

function settings() {
  const env = process.env;
  if (env.TAIKO_DA2_MODE !== undefined) {
    const target = acceptanceTarget();
    if (captured && captured !== target.key) throw Error('Cannot switch the DA2 target in flight');
    return target;
  }
  const host = env.DA2_TEST_SOCKET || '';
  const database = env.DA2_TEST_DB || '';
  const port = Number(env.DA2_TEST_PORT);
  const run = env.TAIKO_DA2_RUN_ID || '';
  if (
    env.NODE_ENV === 'production' ||
    env.TAIKO_ALLOW_TEST_DB_MUTATION !== '1' ||
    !host.startsWith('/') ||
    realpathSync(host) !== host ||
    (statSync(host).mode & 0o077) !== 0 ||
    !/^da2_[a-z0-9_]+_test$/.test(database) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(run)
  ) {
    throw Error('Dedicated DA2 test database required');
  }
  const key = JSON.stringify([host, port, database, run]);
  if (captured && captured !== key) throw Error('Cannot switch the DA2 target in flight');
  return { host, database, port, run, key, pin: undefined, acceptance: false };
}

export function requireTarget() {
  settings();
}

export async function closePostgres() {
  const current = Array.from(connections.values());
  connections.clear();
  await Promise.all(current.map((connection) => connection.end()));
  captured = undefined;
}

const trial = new AsyncLocalStorage<{domain: Domain, sql: Tx, run: string}>();

/** Only the local maintenance harness uses this. No successful commit path. */
export async function rollbackProbe(domain: 'identity' | 'community' | 'product', action: () => Promise<void>) {
  const target = settings();
  if (!target.pin || !target.acceptance || trial.getStore() || process.env.TAIKO_DA2_PROBE !== 'rollback')
    throw Error('Invalid maintenance scope');
  const rollback = new Error('Rollback complete');
  try {
    await execute(domain, async (sql, run) => {
      await trial.run({domain, sql, run}, action);
      throw rollback;
    }, true);
  } catch (error) {
    if (error === rollback) return;
    throw error;
  }
  throw Error('Missing rollback');
}

export async function transaction<T>(domain: Domain, action: (sql: Tx, run: string) => Promise<T>): Promise<T> {
  const current = trial.getStore();
  if (current?.domain === domain) {
    if (settings().run !== current.run) throw Error('Changed maintenance run');
    return action(current.sql, current.run);
  }
  return execute(domain, action, false);
}

async function execute<T>(domain: Domain, action: (sql: Tx, run: string) => Promise<T>, rollbackOnly: boolean): Promise<T> {
  const { host, port, database, run, key, pin, acceptance } = settings();
  captured = key;
  const connection =
    connections.get(domain) ??
    postgres({
      host,
      port,
      database,
      username: acceptance ? 'taiko_viewer' : 'da2_admin',
      password: acceptance
        ? viewerCredential
        : async () => {
            throw Error('Password authentication disabled in DA2 rehearsal');
          },
      ssl: false,
      max: 4,
      connect_timeout: 5,
      idle_timeout: 15,
      prepare: false,
      onnotice: () => {},
    });
  connections.set(domain, connection);
  return (await connection.begin(async (sql) => {
    if (acceptance) {
      const internal = database === 'taiko_da2' && pin && process.env.TAIKO_DA2_MODE === 'production'
        && process.env.TAIKO_DA2_INTERNAL_RUN === run && process.env.NITRO_HOST === '127.0.0.1';
      const writable = rollbackOnly || internal || (pin && ['taiko_da2_wave4', 'taiko_da2_wave5'].includes(database));
      if (rollbackOnly) await sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ WRITE`;
      else if (writable) await sql`SET TRANSACTION ISOLATION LEVEL READ COMMITTED, READ WRITE`;
      else await sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`;
      const [server] = await sql`SELECT current_database() AS db, current_setting('cluster_name') AS cluster,
        current_setting('listen_addresses') AS listeners, inet_server_addr() AS addr, session_user AS login,
        current_setting('transaction_read_only') AS ro`;
      if (
        server.db !== database ||
        server.cluster !== 'taiko-da2' ||
        server.listeners !== '' ||
        server.addr !== null ||
        server.login !== 'taiko_viewer' ||
        server.ro !== (writable ? 'off' : 'on')
      )
        throw Error('Unexpected DA2 acceptance cluster');
    } else {
      const [server] = await sql`SELECT current_database() AS db, current_setting('data_directory') AS directory,
      current_setting('listen_addresses') AS listeners, inet_server_addr() AS addr, session_user AS login`;
      if (
        server.db !== database ||
        server.directory !== host + '/db' ||
        server.listeners !== '' ||
        server.addr !== null ||
        server.login !== 'da2_admin'
      )
        throw Error('Unexpected DA2 cluster');
    }
    if (domain === 'identity') await sql`SET LOCAL ROLE da2_identity_app`;
    else if (domain === 'product') await sql`SET LOCAL ROLE da2_product_app`;
    else if (domain === 'annual') await sql`SET LOCAL ROLE da2_annual_app`;
    else if (domain === 'catalog') await sql`SET LOCAL ROLE da2_catalog_app`;
    else if (domain === 'community') await sql`SET LOCAL ROLE da2_community_app`;
    else if (domain === 'ugc') await sql`SET LOCAL ROLE da2_ugc_app`;
    else if (domain === 'control') await sql`SET LOCAL ROLE da2_control_app`;
    else if (domain === 'admin') await sql`SET LOCAL ROLE da2_admin_app`;
    else throw Error('Unsupported DA2 domain');
    if (pin) {
      const [identity] = await sql`SELECT da2_endpoint.system_id() AS id`;
      const [grant] = await sql`SELECT da2_endpoint.authorized_run()::text AS id`;
      if (grant?.id !== run) throw Error('DA2 business grant mismatch');
      if (identity?.id !== pin) throw Error('DA2 production system identifier mismatch');
    }
    await sql`SET LOCAL search_path = pg_catalog`;
    await sql`SET LOCAL TIME ZONE 'Asia/Shanghai'`;
    await sql`SELECT set_config('taiko.run_id',${run},true)`;
    // The migration lead activates the private run explicitly. A partial/quarantined run cannot serve.
    const [state] = await sql`SELECT bool_and(status='verified') AS healthy,
        bool_or(partition_key='runtime') AS active FROM ${sql(domain + '.partition')} JOIN ${sql(domain + '.migration_run')} USING(run_id)
        WHERE run_id=${run} AND source_system='runtime'`;
    if (!state?.healthy || !state.active) throw Error('Unverified DA2 run');
    if (acceptance) {
      const [match] =
        await sql`SELECT schema_version=(SELECT max(version) FROM ${sql(domain + '.schema_history')}) AS current
        FROM ${sql(domain + '.migration_run')} WHERE run_id=${run}`;
      if (!match?.current) throw Error('DA2 schema mismatch');
    }
    return action(sql, run);
  })) as T;
}

/** Older HTTP DTOs require numbers; never round uint64 identifiers into another account. */
export function numericId(value: unknown) {
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result <= 0 || String(result) !== String(value)) {
    throw Error('Account identifier outside API range');
  }
  return result;
}
