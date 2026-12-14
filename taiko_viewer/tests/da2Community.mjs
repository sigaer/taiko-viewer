import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function verifyCommunity({ http, event, transaction }) {
  const forum = await import('../server/utils/forum/social.ts');
  const { recordThreadHistory } = await import('../server/internal/forum/shared.ts');
  const history = () =>
    transaction('community', async (sql, run) => {
      const [row] =
        await sql`SELECT count(*)::int AS n FROM community.forum_thread_history WHERE run_id=${run} AND user_id=42`;
      return row.n;
    });
  assert.equal((await forum.getForumPreferences(event)).recordHistoryEnabled, true);
  await forum.updateForumPreferences(event, { recordHistoryEnabled: false });
  assert.equal((await forum.getForumPreferences(event)).recordHistoryEnabled, false);
  await recordThreadHistory(42, 1);
  assert.equal(await history(), 0);
  await forum.updateForumPreferences(event, { recordHistoryEnabled: true });
  await Promise.all([recordThreadHistory(42, 1), recordThreadHistory(42, 1)]);
  assert.equal(await history(), 1);
  await forum.clearForumHistory(event);
  assert.equal(await history(), 0);
  assert.equal((await forum.submitForumFeedback(event, { content: 'Synthetic feedback' })).ok, true);
  const { resolveChart } = await import('../server/services/ugc/chart.ts');
  const ugc = await import('../server/services/ugc/write.ts');
  const { getPublicChartUgcSummary, getViewerChartUgcState } = await import('../server/services/ugc/read.ts');
  const chart = await resolveChart(1001, 3);
  assert.equal((await ugc.setChartDifficultyVote(42, chart, -1)).difficultyVote, -1);
  assert.deepEqual((await ugc.replaceChartTags(42, chart, ['rapid', 'rapid'])).tagSlugs, ['rapid']);
  await assert.rejects(ugc.replaceChartTags(42, chart, ['disabled']), (e) => e.statusCode === 400);
  assert.deepEqual((await getViewerChartUgcState(chart, 42)).tagSlugs, ['rapid']);
  const tip = await ugc.upsertChartTip(42, chart, 'Demo  tip');
  assert.equal(tip.body, 'Demo tip');
  await assert.rejects(ugc.setTipHelpful(42, tip.tipId, true), (e) => e.statusCode === 403);
  assert.equal((await ugc.setTipHelpful(43, tip.tipId, true)).helpfulCount, 1);
  assert.equal((await ugc.setTipHelpful(43, tip.tipId, true)).helpfulCount, 1);
  const summaryUgc = await getPublicChartUgcSummary(chart);
  assert.deepEqual(
    summaryUgc.availableTags.map((t) => t.slug),
    ['rapid'],
  );
  assert.equal(summaryUgc.tips[0].author.displayName, 'qa');
  assert.equal(summaryUgc.tips[0].helpfulCount, 1);
  assert.equal((await ugc.deleteChartTip(42, chart)).status, 'deleted');
  assert.equal((await getPublicChartUgcSummary(chart)).tips.length, 0);
  await assert.rejects(ugc.setTipHelpful(43, tip.tipId, true), (e) => e.statusCode === 404);
  const { betaStore } = await import('../server/services/annual-beta/store.ts');
  const { createBetaInvite, validateBetaInvite, redeemBetaInvite } = await import(
    '../server/services/annual-beta/core.ts'
  );
  const { betaContext, recordBetaEvent } = await import('../server/services/annual-beta/events.ts');
  const { hasAccountAnnualSummaryAccess } = await import('../server/services/account/annual-summary/access.ts');
  const beta = betaStore();
  const invite = await createBetaInvite(beta, 'wave1', new Date(Date.now() + 60000));
  const ctx = await betaContext(http(), 43),
    other = await betaContext(http(), 44);
  const pending = await validateBetaInvite(beta, invite.code, ctx.sessionId);
  assert.equal(
    await beta.pending(
      (await import('../server/services/annual-beta/core.ts')).hashBetaToken(pending.token),
      ctx.sessionId,
    ),
    true,
  );
  await assert.rejects(
    redeemBetaInvite(beta, pending.token, other.sessionId, 44),
    (e) => e.code === 'pending_expired',
  );
  const competing = await validateBetaInvite(beta, invite.code, other.sessionId);
  const successes = await Promise.all(
    Array.from({ length: 4 }, () => redeemBetaInvite(beta, pending.token, ctx.sessionId, 43)),
  );
  assert.equal(successes.filter((r) => r.status === 'REDEEMED').length, 1);
  assert.equal(successes.filter((r) => r.status === 'ALREADY_ENTITLED').length, 3);
  await assert.rejects(
    redeemBetaInvite(beta, competing.token, other.sessionId, 44),
    (e) => e.code === 'used_invite',
  );
  assert.equal(await hasAccountAnnualSummaryAccess(43), true);
  assert.equal(await hasAccountAnnualSummaryAccess(44), false);
  await Promise.all([recordBetaEvent(ctx, 'home_view'), recordBetaEvent(ctx, 'home_view')]);
  assert.equal((await beta.latestContext(43)).sessionId, ctx.sessionId);
  await beta.manage('hint', ctx.participantId, 2, false);
  await beta.manage('hint', ctx.participantId, 1, false);
  await beta.feedback(ctx, randomUUID(), 'survey', null, null, { slide: 'opening' }, { resembles: 4 });
  const [summary] = await transaction(
    'annual',
    (sql, run) => sql`SELECT p.hint_level,
    (SELECT count(*)::int FROM annual.web_beta_events WHERE run_id=${run} AND session_id=${ctx.sessionId}) n,
    (SELECT answers FROM annual.web_beta_feedback WHERE run_id=${run} AND participant_id=${ctx.participantId}) answers
    FROM annual.web_beta_participants p WHERE p.run_id=${run} AND p.id=${ctx.participantId}`,
  );
  assert.equal(summary.hint_level, 2);
  assert.equal(summary.n, 0, "retired annual must not record events");
  assert.equal(summary.answers.resembles, 4);
}
