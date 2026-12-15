import { numericId, transaction } from './connection.ts';
import { identity } from './identity.ts';
import { betaParticipantAnalysisFilter } from '../../services/annual-beta/analysis.ts';

export async function betaDashboard(includeInternal = false) {
  const report = await transaction('annual', async (sql, run) => {
    const eligible = betaParticipantAnalysisFilter(sql);
    const participantsFilter = sql`p.run_id=${run} AND (${includeInternal} OR (${eligible}))`;
    const funnel = await sql`SELECT e.event_name, COUNT(DISTINCT e.participant_id)::int AS participants,
        COUNT(*)::int AS events
      FROM annual.web_beta_events e JOIN annual.web_beta_participants p
        ON p.run_id=e.run_id AND p.id=e.participant_id
      WHERE ${participantsFilter} GROUP BY e.event_name`;

    const invites = await sql`SELECT id,cohort,recruitment_source,expires_at,max_uses,used_count,
        disabled_at,created_at,analysis_excluded::int,
        CASE WHEN disabled_at IS NOT NULL THEN 'disabled' WHEN used_count>=max_uses THEN 'redeemed'
          WHEN expires_at<=now() THEN 'expired' ELSE 'available' END AS status
      FROM annual.web_beta_invites
      WHERE run_id=${run} AND (${includeInternal} OR NOT analysis_excluded)
      ORDER BY created_at DESC LIMIT 500`;

    const participants = await sql`WITH activity AS (
        SELECT participant_id,MAX(occurred_at) AS last_seen,COUNT(DISTINCT event_name)::int AS event_types,
          string_agg(DISTINCT event_name, ',' ORDER BY event_name) AS completed_events
        FROM annual.web_beta_events WHERE run_id=${run} GROUP BY participant_id
      )
      SELECT p.id,p.user_id,p.invite_id,p.cohort,p.hint_level,p.hint_recorded_at,
        p.created_at,p.analysis_excluded::int,(NOT (${eligible}))::int AS analysis_excluded_effective,
        e.last_seen,e.event_types,e.completed_events,a.enabled::int AS entitlement_enabled,
        i.expires_at AS invite_expires_at,i.disabled_at AS invite_disabled_at
      FROM annual.web_beta_participants p JOIN activity e ON e.participant_id=p.id
      LEFT JOIN annual.web_annual_summary_access a ON a.run_id=p.run_id AND a.user_id=p.user_id
      LEFT JOIN annual.web_beta_invites i ON i.run_id=p.run_id AND i.id=p.invite_id
      WHERE ${participantsFilter}
      ORDER BY (p.invite_id IS NOT NULL) DESC,e.last_seen DESC LIMIT 200`;

    const times = await sql`SELECT e.participant_id,e.event_name,
        MIN(e.occurred_at) AS first_at,MAX(e.occurred_at) AS last_at
      FROM annual.web_beta_events e JOIN annual.web_beta_participants p
        ON p.run_id=e.run_id AND p.id=e.participant_id
      WHERE ${participantsFilter} GROUP BY e.participant_id,e.event_name`;

    const feedback = await sql`SELECT f.id,f.participant_id,f.kind,f.category,f.summary_id,
        f.context_data AS context_json,f.answers AS answers_json,f.created_at
      FROM annual.web_beta_feedback f JOIN annual.web_beta_participants p
        ON p.run_id=f.run_id AND p.id=f.participant_id
      WHERE ${participantsFilter} ORDER BY f.created_at DESC LIMIT 200`;

    const [activation] = await sql`SELECT COUNT(*)::int AS eligible,
        SUM((p.hint_level<3 AND (SELECT COUNT(DISTINCT e.event_name) FROM annual.web_beta_events e
          WHERE e.run_id=p.run_id AND e.participant_id=p.id AND e.event_name IN
            ('auth_success','beta_invite_redeemed','binding_success','data_sync_success','annual_report_open'))=5
        )::int) AS activated
      FROM annual.web_beta_participants p WHERE ${participantsFilter} AND p.invite_id IS NOT NULL
        AND EXISTS(SELECT 1 FROM annual.web_beta_events e WHERE e.run_id=p.run_id
          AND e.participant_id=p.id AND e.event_name='annual_entry_click' AND e.metadata->>'source'='home_hero')`;

    // Include redeemed invites even if their grant has since expired or been disabled.
    const [inviteTotals] = await sql`SELECT
      (SELECT COUNT(*)::int FROM annual.web_beta_invites WHERE run_id=${run} AND used_count>0
        AND (${includeInternal} OR NOT analysis_excluded)) AS "consumedInvites",
      (SELECT COUNT(DISTINCT a.user_id)::int FROM annual.web_annual_summary_access a
        JOIN annual.web_beta_invites i ON i.run_id=a.run_id AND i.id::text=a.invite_id
        LEFT JOIN annual.web_beta_participants p ON p.run_id=a.run_id AND p.user_id=a.user_id
        WHERE a.run_id=${run} AND a.feature='annual_first_run_beta'
          AND (${includeInternal} OR (NOT i.analysis_excluded AND (p.id IS NULL OR (${eligible}))))) AS "entitledUsers"`;
    return { funnel, invites, participants, times, feedback, activation, inviteTotals };
  });

  const ids = report.participants.flatMap(p => p.user_id === null ? [] : [String(p.user_id)]);
  const profiles = await identity.publicProfiles(ids);
  return {
    analysisMode: includeInternal ? 'operational' : 'beta',
    ...report,
    participants: report.participants.map(p => ({
      ...p,
      user_id: p.user_id === null ? null : numericId(p.user_id),
      username: profiles.get(String(p.user_id))?.displayName ?? null,
    })),
  };
}

export function betaParticipant(id: string) {
  return transaction('annual', async (sql, run) => {
    const events = await sql`SELECT event_name,occurred_at,locale,device_class,route,metadata AS metadata_json
      FROM annual.web_beta_events
      WHERE run_id=${run} AND participant_id=${id} ORDER BY occurred_at LIMIT 1000`;
    const feedback = await sql`SELECT kind,category,context_data AS context_json,answers AS answers_json,created_at
      FROM annual.web_beta_feedback WHERE run_id=${run} AND participant_id=${id} ORDER BY created_at`;
    return { events, feedback };
  });
}
