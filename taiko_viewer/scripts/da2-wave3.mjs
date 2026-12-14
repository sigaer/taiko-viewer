import { randomBytes } from 'node:crypto';
import { closePostgres, transaction, rollbackProbe } from '../server/infrastructure/da2/connection.ts';
import { identity } from '../server/infrastructure/da2/identity.ts';
import { forum, sections } from '../server/infrastructure/da2/community.ts';
import { syncOnce, lastSyncLog, localTargets } from '../server/infrastructure/da2/sync.ts';
import {
  forumProfile,
  threadPage,
  discussion,
  blockedAuthors,
} from '../server/infrastructure/da2/discussion.ts';
import { ratingInputs } from '../server/infrastructure/da2/rating.ts';

function check(ok) {
  if (!ok) throw Error('Acceptance failed');
}
let phase = 'guard';
async function main() {
  const args = process.argv.slice(2);
  check(args.length === 3 && args[0] === '--scope' && args[1] === 'taiko-full');
  if (args[2] === '--dry-run') return console.log('Viewer controlled rollback only');
  check(
    args[2] === '--apply' &&
      process.env.TAIKO_DA2_MODE === 'production' &&
      process.env.TAIKO_DA2_PROBE === 'rollback',
  );
  for (const d of ['identity', 'product', 'community', 'admin', 'catalog', 'control', 'ugc', 'annual']) {
    phase = 'scope-' + d;
    await transaction(d, async (sql, run) => {
      const [row] = await sql`SELECT count(*)::int n FROM ${sql(d + '.migration_run')} WHERE run_id<>${run}`;
      check(row.n === 0);
      await sql`SELECT set_config('taiko.run_id','00000000-0000-0000-0000-000000000000',true)`;
      const [pinned] = await sql`SELECT da2_endpoint.authorized_run()::text AS id,
        EXISTS (SELECT FROM pg_roles WHERE rolname ~ '^da2_.*_loader$' AND pg_has_role(session_user,oid,'SET')) AS loader`;
      check(pinned.id===run && !pinned.loader);
    });
  }
  console.log('viewer grants', 8);
  phase = 'login';
  const token = randomBytes(32).toString('hex');
  const account = await transaction('identity', async (sql, run) => {
    const [row] =
      await sql`SELECT a.id,a.username FROM identity.web_user_accounts a JOIN identity.web_taiko_bindings b
      ON b.run_id=a.run_id AND b.user_id=a.id WHERE a.run_id=${run} AND a.email_verified=1 AND b.is_current=1
      AND b.source='wahlap' ORDER BY b.updated_at DESC LIMIT 1`;
    return row;
  });
  const id = Number(account.id);
  check((await identity.binding(id))?.user_id === id);
  await rollbackProbe('identity', async () => {
    const user = await identity.passwordAccount(account.username, '');
    check(user?.id === id);
    await identity.issue(token, id, new Date(Date.now() + 60000), user.password_hash);
    check((await identity.session(token))?.user_id === id);
    check((await identity.browser(token))?.subject === String(id));
    await identity.revoke(token);
    check((await identity.browser(token)) === null);
  });
  check((await identity.browser(token)) === null);
  console.log('viewer account binding issue session revoke rollback');
  phase = 'feedback';
  const marker = randomBytes(24).toString('hex');
  await rollbackProbe('community', async () => {
    await forum.feedback(id, marker, '', '', '');
  });

  console.log('feedback insert rollback, sections', (await sections()).length);
  phase = 'community';
  check((await forumProfile(id)).user_id === id);
  const blocked = await blockedAuthors(id);
  for (const scope of ['mine', 'replied', 'favorites', 'history', '']) {
    const { rows, total } = await threadPage({
      viewer: id,
      scope,
      hidden: false,
      sort: 'featured',
      section: '',
      kind: '',
      keyword: '',
      song: 0,
      difficulty: 0,
      limit: 5,
      offset: 0,
    });
    check(
      total >= rows.length &&
        rows.every((row) => row.status === 'published' && !blocked.has(row.author_user_id)),
    );
    if (scope === 'mine') check(rows.every((row) => row.author_user_id === id));
    if (!scope) check(rows.length > 0 && (await discussion(rows[0].id, id))?.row.id === rows[0].id);
  }
  console.log('forum viewer filters and detail verified');
  phase = 'rating';
  console.log('rating calibration', Object.keys((await ratingInputs()).values).length);
  phase = 'sync';
  const targets = (await localTargets()).map((t) => t.id);
  const receipts = await transaction(
    'product',
    (sql, run) => sql`SELECT request_id,request_hash,user_id,taiko_id,log_id
    FROM product.web_data_sync_receipts WHERE run_id=${run} ORDER BY created_at DESC`,
  );
  let matched = 0;
  await rollbackProbe('product', async () => {
    for (const r of receipts) {
      const request = {
        requestId: r.request_id,
        requestHash: r.request_hash,
        userId: Number(r.user_id),
        binding: { taiko_id: r.taiko_id },
        targetIds: targets,
      };
      const log = await syncOnce(request, 1800000);
      check(log.id === Number(r.log_id));
      if (!matched) {
        let rejected = false;
        try {
          const altered = (r.request_hash[0] === 'a' ? 'b' : 'a') + r.request_hash.slice(1);
          await syncOnce({ ...request, requestHash: altered }, 1800000);
        } catch (error) {
          rejected = error.statusCode === 409;
        }
        check(rejected);
        console.log('modified sync replay rejected');
      }
      matched++;
    }
  });
  check(matched === 403 && (await lastSyncLog(Number(receipts[0].user_id))));
  console.log('completed sync replay', matched);
}
try {
  await main();
} catch (error) {
  console.log(
    'hold',
    phase,
    error.code || error.statusCode || error.name,
    String(error.stack)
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
