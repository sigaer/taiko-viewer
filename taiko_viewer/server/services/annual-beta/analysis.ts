import type { Tx } from '../../infrastructure/da2/connection.ts';

// T3 participants remain in the funnel. The activation query alone excludes
// guided sessions. Accounts granted access without an invite are internal.
export const betaParticipantAnalysisFilter = (sql: Tx) => sql`
  NOT p.analysis_excluded AND NOT EXISTS (
    SELECT 1 FROM annual.web_annual_summary_access internal_access
    WHERE internal_access.run_id=p.run_id AND internal_access.user_id=p.user_id
      AND internal_access.invite_id IS NULL
  )`;
