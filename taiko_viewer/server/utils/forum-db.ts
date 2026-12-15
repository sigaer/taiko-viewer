import { postgresMode, transaction } from '../infrastructure/da2/connection.ts';
import { ensureAccountSchema, getAccountDb } from "./account-db";
import { CREATE_FORUM_TABLES } from "./forum-schema-definition";
import { schemaRequirement, validateSchemaTables } from "./account-schema-runtime";
const requirements = CREATE_FORUM_TABLES.map(schemaRequirement);
export const ensureForumSchema = async () => {
  if (postgresMode()) {
    await transaction('community', async (sql) => { await sql`SELECT user_id FROM community.forum_user_profiles LIMIT 0`; });
    return;
  }
  await ensureAccountSchema();
  await validateSchemaTables(getAccountDb(), requirements, "forum");
};
