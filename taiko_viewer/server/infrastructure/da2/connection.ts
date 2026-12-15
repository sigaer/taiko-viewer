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
  // A catalog read often spans metadata and multiple typed rows. Admin
  // publications use the admin transaction, never this read snapshot.
  const writable = rollbackOnly || (domain !== 'catalog' && (!acceptance || Boolean(pin && process.env.TAIKO_DA2_MODE === 'production'
    && process.env.TAIKO_DA2_INTERNAL_RUN === run && process.env.NITRO_HOST === '127.0.0.1')));
  const isolation = rollbackOnly ? 'isolation level repeatable read read write'
    : writable ? 'isolation level read committed read write' : 'isolation level repeatable read read only';
  return (await connection.begin(isolation, async (sql) => {
    if (!acceptance) {
      const [server] = await sql`SELECT current_database() AS db, current_setting('data_directory') AS directory,
        current_setting('listen_addresses') AS listeners, inet_server_addr() AS addr, session_user AS login`;
      if (server.db !== database || server.directory !== host + '/db' || server.listeners !== ''
          || server.addr !== null || server.login !== 'da2_admin') throw Error('Unexpected DA2 cluster');
    }
    const role = 'da2_' + domain + '_app';
    if (!['identity','product','annual','catalog','community','ugc','admin','control'].includes(domain))
      throw Error('Unsupported DA2 domain');
    await sql`SET LOCAL ROLE ${sql(role)}`;
    // Set the transaction scope before querying RLS-protected tables. Keep the
    // dynamic grant, role and active run check on every checkout of a pooled client.
    const [server] = await sql`SELECT set_config('taiko.run_id',${run},true),
      set_config('search_path','pg_catalog',true),set_config('TimeZone','Asia/Shanghai',true),
      current_user AS role,current_database() AS db,current_setting('cluster_name') AS cluster,
      current_setting('listen_addresses') AS listeners,inet_server_addr() AS addr,session_user AS login,
      current_setting('transaction_read_only') AS ro
      ${pin ? sql`,da2_endpoint.system_id() AS pin,da2_endpoint.authorized_run()::text AS grant_id` : sql``}`;
    if (server.role !== role || (acceptance && (server.db !== database || server.cluster !== 'taiko-da2'
        || server.listeners !== '' || server.addr !== null || server.login !== 'taiko_viewer'
        || server.ro !== (writable ? 'off' : 'on')))) throw Error('Unexpected DA2 service identity');
    if (pin && (server.grant_id !== run || server.pin !== pin)) throw Error('DA2 business grant mismatch');
    const [state] = await sql`SELECT 1 FROM ${sql(domain + '.migration_run')} r
      WHERE run_id=${run} AND source_system='runtime'
        AND EXISTS(SELECT FROM ${sql(domain + '.partition')} p
          WHERE p.run_id=r.run_id AND partition_key='runtime' AND status='verified')
        AND NOT EXISTS(SELECT FROM ${sql(domain + '.partition')} p WHERE p.run_id=r.run_id AND status<>'verified')
        ${acceptance ? sql`AND schema_version=(SELECT max(version) FROM ${sql(domain + '.schema_history')})` : sql``}`;
    if (!state) throw Error('Unverified DA2 run');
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
