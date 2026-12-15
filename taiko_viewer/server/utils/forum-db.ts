import { transaction } from '../infrastructure/da2/connection.ts';
export const ensureForumSchema = async () => {
  await transaction('community', async (sql) => { await sql`SELECT user_id FROM community.forum_user_profiles LIMIT 0`; });
    return;
};
