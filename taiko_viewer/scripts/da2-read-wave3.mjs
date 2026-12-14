import { createHash } from 'node:crypto';
import { closePostgres, transaction } from '../server/infrastructure/da2/connection.ts';
import { identity } from '../server/infrastructure/da2/identity.ts';
import { profileSnapshot } from '../server/infrastructure/da2/profile.ts';
import { withPublicationLease } from '../server/infrastructure/taiko-publication/client.ts';

function check(ok) {
  if (!ok) throw Error('Bridge guard');
}

async function main() {
  const args = process.argv.slice(2);
  check(args.length === 3 && args[0] === '--scope' && args[1] === 'taiko-full');
  if (args[2] === '--dry-run') return console.log('One local profile and read-only score lease');
  check(args[2] === '--apply' && process.env.TAIKO_DA2_MODE === 'production');
  const id = await transaction('identity', async (sql, run) => {
    const [row] = await sql`SELECT user_id FROM identity.web_taiko_bindings
       WHERE run_id=${run} AND is_current=1 AND source='wahlap'
       ORDER BY updated_at DESC,id DESC LIMIT 1`;
    return Number(row.user_id);
  });
  const profile = await profileSnapshot(id);
  const binding = await identity.binding(id);
  check(profile?.account.id === id && profile.bindings[0].id === binding?.id);
  await withPublicationLease(
    {
      root: '/nonexistent',
      repoRoot: '/nonexistent',
      identity: binding.taiko_id,
      mode: 'read',
      lifetimeSeconds: 30,
    },
    async (lease) => {
      const ref = lease.currentOnly || lease.view?.files.current;
      check(ref && lease.readObject && lease.alive());
      const bytes = await lease.readObject('current', ref, false);
      check(createHash('sha256').update(bytes).digest('hex') === ref.sha256);
      check(Array.isArray(JSON.parse(bytes).songs));
      check((await identity.binding(id))?.id === binding.id && lease.alive());
      console.log('profile binding worker score checksum verified');
    },
  );
}
try {
  await main();
} catch (e) {
  console.log(
    'hold',
    e.name,
    e.code || e.statusCode || '',
    String(e.stack)
      .split('\n')
      .filter((s) => s.includes('file:///'))
      .slice(0, 3)
      .map((x) => x.split('/').pop())
      .join(' '),
  );
  process.exitCode = 1;
} finally {
  await closePostgres();
}
