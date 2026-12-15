import { createError } from 'h3';
import type { BindingRow } from '../../internal/account/binding-read.ts';
import { transaction } from './connection.ts';

const changed = () => createError({statusCode:409, statusMessage:'profile-changed'});

export function readShowcase(binding: BindingRow) {
  return transaction('identity', async (sql, run) => {
    const rows = await sql`SELECT b.mydon_showcase_layout, t.title_name
      FROM identity.web_taiko_bindings b
      LEFT JOIN identity.web_taiko_binding_mydon_showcase_titles t
        ON t.run_id=b.run_id AND t.binding_id=b.id
      WHERE b.run_id=${run} AND b.user_id=${binding.user_id} AND b.id=${binding.id}
        AND b.taiko_id=${binding.taiko_id} AND NOT EXISTS (
          SELECT FROM identity.web_taiko_binding_revocations r WHERE r.run_id=b.run_id AND r.binding_id=b.id)
      ORDER BY t.slot_index,t.id`;
    if (!rows.length) throw changed();
    return {
      layout: rows[0].mydon_showcase_layout,
      titles: rows.flatMap(row => row.title_name == null ? [] : [String(row.title_name)])
    };
  });
}

export function replaceShowcase(binding: BindingRow, titles: string[] | null, layout: string) {
  return transaction('identity', async (sql, run) => {
    const [target] = await sql`SELECT identity.lock_owned_binding(${run},${binding.user_id},${binding.id},true) AS owned`;
    if (!target.owned) throw changed();
    const changedRows = await sql`UPDATE identity.web_taiko_bindings b SET mydon_showcase_layout=${layout}
      WHERE b.run_id=${run} AND b.user_id=${binding.user_id} AND b.id=${binding.id}
        AND b.taiko_id=${binding.taiko_id} AND b.is_current=${binding.is_current}
        AND b.mydon_showcase_layout=${binding.mydon_showcase_layout}
        AND b.id=(SELECT id FROM identity.web_taiko_bindings WHERE run_id=${run}
          AND user_id=${binding.user_id} ORDER BY is_current DESC,id LIMIT 1)
        AND NOT EXISTS (SELECT FROM identity.web_taiko_binding_revocations r
          WHERE r.run_id=b.run_id AND r.binding_id=b.id)`;
    if (changedRows.count !== 1) throw changed();
    if (titles === null) return;
    await sql`DELETE FROM identity.web_taiko_binding_mydon_showcase_titles
      WHERE run_id=${run} AND binding_id=${binding.id}`;
    for (const [index,title] of titles.entries()) {
      await sql`INSERT INTO identity.web_taiko_binding_mydon_showcase_titles
        (run_id,partition_key,id,binding_id,slot_index,title_name,created_at,updated_at)
        VALUES(${run},'runtime',nextval('identity.showcase_seq'),${binding.id},${index+1},${title},localtimestamp,localtimestamp)`;
    }
  });
}
