import { randomUUID } from 'node:crypto';
import type { BetaContext } from '../../services/annual-beta/events.ts';
import {
  BETA_FEATURE,
  BetaError,
  hashBetaToken,
  newBetaToken,
  checkInvite,
} from '../../services/annual-beta/core.ts';
import { transaction, numericId } from './connection.ts';
import { identity } from './identity.ts';

export const beta = {
  async session(token: string, user: number | null) {
    if (user !== null && !(await identity.exists(user))) throw new BetaError('unauthenticated', 401);
    return transaction('annual', async (sql, run) => {
      const prior = /^[A-Za-z0-9_-]{43}$/.test(token) ? hashBetaToken(token) : null;
      const [old] = prior
        ? await sql`SELECT s.id,p.id AS participant,p.user_id FROM annual.web_beta_sessions s
        JOIN annual.web_beta_participants p ON p.run_id=s.run_id AND p.id=s.participant_id
        WHERE s.run_id=${run} AND s.id=${prior} AND s.expires_at>now() FOR UPDATE OF s`
        : [];
      const reuse = old && (old.user_id === null || String(old.user_id) === String(user));
      const fresh = reuse ? null : newBetaToken();
      const sid = fresh ? hashBetaToken(fresh) : prior!;
      let participant = reuse ? old.participant : null;
      if (user !== null || !participant) {
        const id = randomUUID();
        await sql`INSERT INTO annual.web_beta_participants(run_id,id,user_id)
           VALUES(${run},${id},${user}) ON CONFLICT(run_id,user_id) DO NOTHING`;
        participant =
          user === null
            ? id
            : (
                await sql`SELECT id FROM annual.web_beta_participants
            WHERE run_id=${run} AND user_id=${user}`
              )[0].id;
      }
      if (fresh)
        await sql`INSERT INTO annual.web_beta_sessions(run_id,id,participant_id,expires_at)
         VALUES(${run},${sid},${participant},now()+interval '12 hours')`;
      else if (old.participant !== participant) {
        await sql`UPDATE annual.web_beta_sessions SET participant_id=${participant} WHERE run_id=${run} AND id=${sid}`;
        await sql`UPDATE annual.web_beta_events SET participant_id=${participant},user_id=${user}
          WHERE run_id=${run} AND session_id=${sid} AND user_id IS NULL`;
      }
      const [row] =
        await sql`SELECT invite_id FROM annual.web_beta_participants WHERE run_id=${run} AND id=${participant}`;
      return { fresh, sessionId: sid, participantId: String(participant), inviteId: row.invite_id };
    });
  },
  create(id: string, hash: string, cohort: string, source: string, expires: Date) {
    return transaction('annual', async (sql, run) => {
      await sql`INSERT INTO annual.web_beta_invites(run_id,id,code_hash,cohort,recruitment_source,expires_at)
        VALUES(${run},${id},${hash},${cohort},${source},${expires})`;
    });
  },
  validate(code: string, session: string) {
    return transaction('annual', async (sql, run) => {
      const [invite] =
        await sql`SELECT * FROM annual.web_beta_invites WHERE run_id=${run} AND code_hash=${hashBetaToken(code)}`;
      checkInvite(invite);
      const token = newBetaToken(),
        expiresAt = new Date(Date.now() + 30 * 60_000);
      const row =
        await sql`INSERT INTO annual.web_beta_pending(run_id,token_hash,session_id,invite_id,expires_at)
         SELECT ${run},${hashBetaToken(token)},id,${invite.id},${expiresAt}
          FROM annual.web_beta_sessions WHERE run_id=${run} AND id=${session} AND expires_at>now()`;
      if (!row.count) throw new BetaError('pending_expired');
      return { token, inviteId: invite.id, expiresAt };
    });
  },
  pending(hash: string, session: string) {
    return transaction('annual', async (sql, run) => {
      const [pending] = await sql`SELECT FROM annual.web_beta_pending
       WHERE run_id=${run} AND token_hash=${hash} AND session_id=${session} AND expires_at>now() AND redeemed_by IS NULL`;
      return Boolean(pending);
    });
  },
  async redeem(token: string, session: string, user: number) {
    if (!(await identity.exists(user))) throw new BetaError('unauthenticated', 401);
    return transaction('annual', async (sql, run) => {
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${run + '/beta/' + numericId(user)},0))`;
      const [access] =
        await sql`SELECT * FROM annual.web_annual_summary_access WHERE run_id=${run} AND user_id=${user}`;
      if (access) {
        if (!access.enabled) throw new BetaError('entitlement_disabled', 403);
        if (access.feature !== BETA_FEATURE) throw new BetaError('entitlement_conflict', 409);
        return { inviteId: access.invite_id, reused: true, status: 'ALREADY_ENTITLED' as const };
      }
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new BetaError('pending_expired');
      const digest = hashBetaToken(token);
      const [pending] = await sql`SELECT pending.* FROM annual.web_beta_pending pending
        JOIN annual.web_beta_sessions s ON s.run_id=pending.run_id AND s.id=pending.session_id
        JOIN annual.web_beta_participants p ON p.run_id=s.run_id AND p.id=s.participant_id
        WHERE pending.run_id=${run} AND pending.token_hash=${digest} AND pending.session_id=${session}
          AND pending.expires_at>now() AND s.expires_at>now() AND p.user_id=${user} FOR UPDATE OF pending,s`;
      if (!pending) throw new BetaError('pending_expired');
      if (pending.redeemed_by) throw new BetaError('pending_used', 409);
      const [invite] =
        await sql`SELECT * FROM annual.web_beta_invites WHERE run_id=${run} AND id=${pending.invite_id} FOR UPDATE`;
      checkInvite(invite);
      const changed = await sql`UPDATE annual.web_beta_invites SET used_count=used_count+1
        WHERE run_id=${run} AND id=${invite.id} AND disabled_at IS NULL AND expires_at>clock_timestamp() AND used_count=0 AND max_uses>0`;
      if (!changed.count) throw new BetaError('used_invite', 409);
      await sql`INSERT INTO annual.web_annual_summary_access(run_id,partition_key,user_id,note,invite_id,feature,enabled)
        VALUES(${run},'runtime',${user},'Closed beta',${invite.id},${BETA_FEATURE},true)`;
      const updated =
        await sql`UPDATE annual.web_beta_participants SET invite_id=${invite.id},cohort=${invite.cohort}
         WHERE run_id=${run} AND user_id=${user} AND invite_id IS NULL`;
      if (!updated.count) throw new BetaError('invite_attribution_conflict', 409);
      await sql`UPDATE annual.web_beta_pending SET redeemed_by=${user},redeemed_at=now()
         WHERE run_id=${run} AND token_hash=${digest}`;
      return { inviteId: String(invite.id), reused: false, status: 'REDEEMED' as const };
    });
  },
  latestContext(userId: number): Promise<BetaContext | null> {
    return transaction('annual', async (sql, run) => {
      const [row] = await sql`SELECT p.id,p.invite_id,s.id AS session_id,c.locale,c.device_class,c.route
        FROM annual.web_beta_participants p JOIN annual.web_beta_sessions s ON p.run_id=s.run_id AND p.id=s.participant_id
        LEFT JOIN LATERAL (SELECT locale,device_class,route FROM annual.web_beta_events e
          WHERE e.run_id=s.run_id AND e.session_id=s.id ORDER BY occurred_at DESC,event_id DESC LIMIT 1) c ON true
        WHERE p.run_id=${run} AND p.user_id=${numericId(userId)} ORDER BY s.created_at DESC,s.id DESC LIMIT 1`;
      if (!row) return null;
      return {
        participantId: row.id,
        inviteId: row.invite_id,
        userId,
        sessionId: row.session_id,
        locale: row.locale || 'zh',
        device: row.device_class || 'desktop',
        route: row.route || '/annual',
      };
    });
  },
  event(
    ctx: BetaContext,
    name: string,
    metadata: unknown,
    key: string | null,
    version: string,
    algorithm: string,
  ) {
    return transaction('annual', async (sql, run) => {
      await sql`INSERT INTO annual.web_beta_events(run_id,event_id,participant_id,user_id,invite_id,session_id,
        event_name,app_version,algorithm_version,locale,device_class,route,metadata,dedup_key)
        SELECT ${run},${randomUUID()},s.participant_id,p.user_id,${ctx.inviteId},s.id,
          ${name},${version},${algorithm},${ctx.locale},${ctx.device},${ctx.route},${JSON.stringify(metadata)}::text::jsonb,${key}
          FROM annual.web_beta_sessions s JOIN annual.web_beta_participants p
            ON s.run_id=p.run_id AND s.participant_id=p.id
          WHERE s.run_id=${run} AND s.id=${ctx.sessionId} AND p.id=${ctx.participantId}
            AND p.user_id IS NOT DISTINCT FROM ${ctx.userId}
          ON CONFLICT(run_id,session_id,dedup_key) DO NOTHING`;
    });
  },
  feedback(
    ctx: BetaContext,
    id: string,
    kind: string,
    category: string | null,
    summary: string | null,
    context: unknown,
    answers: unknown,
  ) {
    return transaction('annual', async (sql, run) => {
      const result = await sql`INSERT INTO annual.web_beta_feedback
        (run_id,id,participant_id,user_id,kind,category,summary_id,context_data,answers)
        SELECT ${run},${id},p.id,p.user_id,${kind},${category},${summary},
          ${JSON.stringify(context)}::text::jsonb,${JSON.stringify(answers)}::text::jsonb
        FROM annual.web_beta_participants p WHERE p.run_id=${run} AND p.user_id=${ctx.userId} AND p.id=${ctx.participantId}`;
      if (result.count !== 1) throw new BetaError('unauthenticated', 401);
    });
  },
  manage(action: string, id: string, level: number, excluded: boolean) {
    return transaction('annual', async (sql, run) => {
      if (action === 'hint')
        await sql`UPDATE annual.web_beta_participants SET hint_level=greatest(hint_level,${level}),hint_recorded_at=now()
         WHERE run_id=${run} AND id=${id}`;
      else if (action === 'disable_invite')
        await sql`UPDATE annual.web_beta_invites SET disabled_at=now()
         WHERE run_id=${run} AND id=${id}`;
      else if (action === 'exclude_analysis') {
        await sql`UPDATE annual.web_beta_participants SET analysis_excluded=${excluded} WHERE run_id=${run} AND id=${id}`;
        await sql`UPDATE annual.web_beta_invites i SET analysis_excluded=${excluded} WHERE i.run_id=${run}
          AND (i.id IN (SELECT invite_id FROM annual.web_beta_participants WHERE run_id=${run} AND id=${id})
           OR EXISTS (SELECT FROM annual.web_beta_pending p JOIN annual.web_beta_sessions s
            ON p.session_id=s.id AND p.run_id=s.run_id WHERE p.run_id=${run} AND p.invite_id=i.id AND s.participant_id=${id}))`;
      } else throw new BetaError('invalid_action');
    });
  },
};
