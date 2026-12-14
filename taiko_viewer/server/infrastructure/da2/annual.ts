import { numericId, transaction } from './connection.ts';

export const annual = {
  loadPolicy() {
    return transaction('annual', async (sql, run) => {
      const [policy] =
        await sql`SELECT mode,pause_generation AS "pauseGeneration",pause_rendering AS "pauseRendering",
        refresh_imports AS "refreshImports",archive_fallback AS "archiveFallback" FROM annual.policy
        WHERE run_id=${run}`;
      return policy;
    });
  },
  access(userId: number) {
    return transaction('annual', async (sql, run) => {
      const [allowed] = await sql`SELECT FROM annual.web_annual_summary_access
        WHERE run_id=${run} AND user_id=${numericId(userId)} AND enabled AND feature='annual_first_run_beta'`;
      return Boolean(allowed);
    });
  },
};
