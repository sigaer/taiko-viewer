/** Explicit DA2 rehearsal. No production DSN, implicit driver fallback or process-global SET ROLE. */
import postgres, { type TransactionSql } from 'postgres';
import { realpathSync, statSync } from 'node:fs';

type Domain = 'identity' | 'product' | 'annual' | 'catalog' | 'community' | 'ugc' | 'admin' | 'control';
export type Tx = TransactionSql;
// A Product transaction may consult the read-only Catalog and Identity repositories.
// Dedicated pools prevent a queue of Product writers from starving those lookups.
const connections = new Map<Domain, ReturnType<typeof postgres>>();
let captured: string | undefined;

export function postgresMode() {
  return process.env.TAIKO_DA2_RUN_ID !== undefined || captured !== undefined;
}

function settings() {
  const env = process.env;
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
  return { host, database, port, run, key };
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

export async function transaction<T>(domain: Domain, action: (sql: Tx, run: string) => Promise<T>): Promise<T> {
  const { host, port, database, run, key } = settings();
  captured = key;
  const connection =
    connections.get(domain) ??
    postgres({
      host,
      port,
      database,
      username: 'da2_admin',
      password: async () => {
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
    if (domain === 'identity') await sql`SET LOCAL ROLE da2_identity_app`;
    else if (domain === 'product') await sql`SET LOCAL ROLE da2_product_app`;
    else if (domain === 'annual') await sql`SET LOCAL ROLE da2_annual_app`;
    else if (domain === 'catalog') await sql`SET LOCAL ROLE da2_catalog_app`;
    else if (domain === 'community') await sql`SET LOCAL ROLE da2_community_app`;
    else if (domain === 'ugc') await sql`SET LOCAL ROLE da2_ugc_app`;
    else if (domain === 'control') await sql`SET LOCAL ROLE da2_control_app`;
    else if (domain === 'admin') await sql`SET LOCAL ROLE da2_admin_app`;
    else throw Error('Unsupported DA2 domain');
    await sql`SET LOCAL search_path = pg_catalog`;
    await sql`SET LOCAL TIME ZONE 'Asia/Shanghai'`;
    await sql`SELECT set_config('taiko.run_id',${run},true)`;
    // The migration lead activates the private run explicitly. A partial/quarantined run cannot serve.
    const [state] = await sql`SELECT bool_and(status='verified') AS healthy,
        bool_or(partition_key='runtime') AS active FROM ${sql(domain + '.partition')} JOIN ${sql(domain + '.migration_run')} USING(run_id)
        WHERE run_id=${run} AND source_system='runtime'`;
    if (!state?.healthy || !state.active) throw Error('Unverified DA2 run');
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
