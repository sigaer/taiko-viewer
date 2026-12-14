import { postgresMode, transaction, numericId } from '../infrastructure/da2/connection.ts';
import type { AccountTitle } from "~/types/account-title";
import { getAccountDb } from "./account-db";
import { schemaRequirement, validateSchemaTables } from "./account-schema-runtime";
import { ACCOUNT_TITLE_TABLE_SQL } from "../services/account-titles/schema";
import { readAccountTitles, groupAccountTitles } from "../services/account-titles/repository";

const requirements = [schemaRequirement(ACCOUNT_TITLE_TABLE_SQL)];
export async function getAccountTitlesMap(userIds: number[]) {
  if (!userIds.length) return new Map<number, AccountTitle[]>();
  if (postgresMode()) return transaction('product', async (sql, run) => {
    const rows = await sql`SELECT user_id,title_key FROM product.web_account_titles
      WHERE run_id=${run} AND revoked_at IS NULL AND user_id IN ${sql(userIds.map(numericId))} ORDER BY title_key`;
    return groupAccountTitles(rows.map((row) => ({ user_id: numericId(row.user_id), title_key: row.title_key })));
  });
  const db = getAccountDb();
  await validateSchemaTables(db, requirements, "account-titles");
  return readAccountTitles(db, userIds);
}
