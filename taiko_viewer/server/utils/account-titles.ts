import { transaction, numericId } from '../infrastructure/da2/connection.ts';
import type { AccountTitle } from "~/types/account-title";
import { groupAccountTitles } from "../services/account-titles/repository";

export async function getAccountTitlesMap(userIds: number[]) {
  if (!userIds.length) return new Map<number, AccountTitle[]>();
  return transaction('product', async (sql, run) => {
    const rows = await sql`SELECT user_id,title_key FROM product.web_account_titles
      WHERE run_id=${run} AND revoked_at IS NULL AND user_id IN ${sql(userIds.map(numericId))} ORDER BY title_key`;
    return groupAccountTitles(rows.map((row) => ({ user_id: numericId(row.user_id), title_key: row.title_key })));
  });
}
