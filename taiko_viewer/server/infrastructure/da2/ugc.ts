import { createError } from 'h3';
import type { ResolvedUgcChart } from '../../services/ugc/chart.ts';
import type { ViewerChartUgcState } from '../../../types/ugc.ts';
import { numericId, transaction, type Tx } from './connection.ts';
import { identity } from './identity.ts';

const fail = (statusCode: number, message: string) => createError({ statusCode, message });

async function change<T>(user: number, chart: ResolvedUgcChart, work: (sql: Tx, run: string) => Promise<T>) {
  if (!(await identity.exists(user))) throw fail(401, '请先登录');
  return transaction('ugc', async (sql, run) => {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${run + '/ugc/' + numericId(user)},0))`;
    const [active] =
      await sql`SELECT FROM ugc.ugc_charts WHERE run_id=${run} AND chart_id=${numericId(chart.chartId)}
      AND song_id=${chart.songId} AND difficulty_code=${chart.difficultyCode} AND status='active'
      AND catalog_revision=${chart.catalogRevision} AND source_key=${chart.sourceKey}`;
    if (!active) throw fail(410, '谱面当前不可用');
    return work(sql, run);
  });
}

export const ugc = {
  async summary(chart: ResolvedUgcChart, limit: number) {
    const id = numericId(chart.chartId);
    const [votes, tags, counts, available, tips] = await transaction('ugc', async (sql, run) => {
      const votes = await sql`SELECT value,verified_play AS "verifiedPlay" FROM ugc.chart_difficulty_votes
        WHERE run_id=${run} AND chart_id=${id} ORDER BY user_id`;
      const tags =
        await sql`SELECT t.slug,t.label_key AS "labelKey",t.group_key AS "groupKey",count(*)::int AS count
        FROM ugc.chart_tag_votes v JOIN ugc.ugc_tags t USING(run_id,tag_id)
        WHERE v.run_id=${run} AND v.chart_id=${id} AND t.status='active'
        GROUP BY t.run_id,t.tag_id ORDER BY count DESC,t.sort_order,t.slug`;
      const counts = await sql`SELECT count(DISTINCT user_id)::int AS count
        FROM ugc.chart_tag_votes v JOIN ugc.ugc_tags t USING(run_id,tag_id)
        WHERE v.run_id=${run} AND v.chart_id=${id} AND t.status='active'`;
      const available =
        await sql`SELECT slug,label_key AS "labelKey",group_key AS "groupKey",sort_order AS "sortOrder"
        FROM ugc.ugc_tags WHERE run_id=${run} AND status='active' ORDER BY sort_order,slug`;
      const tips = await sql`SELECT t.tip_id AS "tipId",t.author_user_id::text AS author,
        t.body_text AS body,t.verified_play AS "verifiedPlay",t.created_at AS "createdAt",
        count(h.user_id)::int AS "helpfulCount" FROM ugc.chart_tips t LEFT JOIN ugc.chart_tip_helpful h USING(run_id,tip_id)
        WHERE t.run_id=${run} AND t.chart_id=${id} AND t.status='active' GROUP BY t.run_id,t.tip_id
        ORDER BY "helpfulCount" DESC,t.created_at DESC,t.tip_id DESC LIMIT ${limit}`;
      return [votes, tags, counts, available, tips] as const;
    });
    const profiles = await identity.publicProfiles(tips.flatMap((t) => (t.author ? [t.author] : [])));
    return [
      votes,
      tags,
      counts,
      available,
      tips.map((t) => ({
        tipId: t.tipId,
        body: t.body,
        verifiedPlay: t.verifiedPlay,
        createdAt: t.createdAt,
        helpfulCount: t.helpfulCount,
        displayName: profiles.get(t.author)?.displayName,
        avatarUrl: profiles.get(t.author)?.avatarUrl,
      })),
    ] as const;
  },
  async state(user: number, chart: ResolvedUgcChart): Promise<ViewerChartUgcState> {
    return transaction('ugc', async (sql, run) => {
      const id = numericId(chart.chartId);
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${run + '/ugc/' + numericId(user)},0))`;
      const [vote] =
        await sql`SELECT value FROM ugc.chart_difficulty_votes WHERE run_id=${run} AND user_id=${user} AND chart_id=${id}`;
      const tags = await sql`SELECT t.* FROM ugc.chart_tag_votes v JOIN ugc.ugc_tags t USING(run_id,tag_id)
        WHERE v.run_id=${run} AND user_id=${user} AND chart_id=${id} ORDER BY sort_order,slug`;
      const [tip] =
        await sql`SELECT tip_id,body_text,status FROM ugc.chart_tips WHERE run_id=${run} AND chart_id=${id} AND author_user_id=${user}`;
      const helpful =
        await sql`SELECT t.tip_id FROM ugc.chart_tips t JOIN ugc.chart_tip_helpful h USING(run_id,tip_id)
        WHERE t.run_id=${run} AND t.chart_id=${id} AND h.user_id=${user} AND t.status='active' ORDER BY t.tip_id`;
      return {
        chart: { chartId: String(id), songId: chart.songId, difficultyCode: chart.difficultyCode },
        difficultyVote: vote?.value ?? null,
        tagSlugs: tags.map((t) => t.slug),
        tagSelections: tags.map((t) => ({
          slug: t.slug,
          labelKey: t.label_key,
          groupKey: t.group_key,
          sortOrder: t.sort_order,
          status: t.status,
        })),
        tip: tip ? { tipId: String(tip.tip_id), body: tip.body_text, status: tip.status } : null,
        helpfulTipIds: helpful.map((row) => String(row.tip_id)),
      };
    });
  },
  vote(user: number, chart: ResolvedUgcChart, value: number | null, verified: boolean) {
    return change(user, chart, async (sql, run) => {
      if (value === null)
        await sql`DELETE FROM ugc.chart_difficulty_votes WHERE run_id=${run} AND chart_id=${chart.chartId} AND user_id=${user}`;
      else
        await sql`INSERT INTO ugc.chart_difficulty_votes(run_id,chart_id,user_id,value,verified_play)
        VALUES(${run},${chart.chartId},${user},${value},${verified}) ON CONFLICT(run_id,chart_id,user_id)
        DO UPDATE SET value=excluded.value,verified_play=excluded.verified_play,updated_at=now()`;
    });
  },
  tags(user: number, chart: ResolvedUgcChart, slugs: string[], verified: boolean) {
    return change(user, chart, async (sql, run) => {
      await sql`DELETE FROM ugc.chart_tag_votes WHERE run_id=${run} AND user_id=${user} AND chart_id=${chart.chartId}`;
      if (!slugs.length) return;
      const inserted = await sql`INSERT INTO ugc.chart_tag_votes(run_id,chart_id,user_id,tag_id,verified_play)
        SELECT run_id,${chart.chartId},${user},tag_id,${verified} FROM ugc.ugc_tags
        WHERE run_id=${run} AND slug IN ${sql(slugs)} AND status='active'`;
      if (inserted.count !== slugs.length) throw fail(400, '包含不可用的谱面标签');
    });
  },
  tip(user: number, chart: ResolvedUgcChart, body: string, verified: boolean) {
    return change(user, chart, async (sql, run) => {
      const [row] =
        await sql`INSERT INTO ugc.chart_tips AS t(run_id,chart_id,author_user_id,body_text,status,verified_play)
        VALUES(${run},${chart.chartId},${user},${body},'active',${verified})
        ON CONFLICT(run_id,chart_id,author_user_id) DO UPDATE SET body_text=excluded.body_text,status='active',
          verified_play=excluded.verified_play,updated_at=now(),deleted_at=null WHERE t.status<>'hidden' RETURNING tip_id`;
      if (!row) throw fail(403, '该提示当前不可编辑');
      return { tipId: String(row.tip_id), body, status: 'active' as const };
    });
  },
  deleteTip(user: number, chart: ResolvedUgcChart) {
    return change(user, chart, async (sql, run) => {
      const [tip] =
        await sql`SELECT tip_id,status FROM ugc.chart_tips WHERE run_id=${run} AND chart_id=${chart.chartId}
        AND author_user_id=${user} FOR UPDATE`;
      if (!tip) throw fail(404, '提示不存在');
      if (tip.status === 'hidden') throw fail(403, '该提示当前不可删除');
      await sql`UPDATE ugc.chart_tips SET status='deleted',deleted_at=now(),updated_at=now()
        WHERE run_id=${run} AND tip_id=${tip.tip_id}`;
      return { tipId: String(tip.tip_id), status: 'deleted' as const };
    });
  },
  async helpful(user: number, id: number, enabled: boolean) {
    if (!(await identity.exists(user))) throw fail(401, '请先登录');
    return transaction('ugc', async (sql, run) => {
      const [tip] =
        await sql`SELECT t.status,t.author_user_id,c.status AS chart_status
        FROM ugc.chart_tips t JOIN ugc.ugc_charts c USING(run_id,chart_id)
        WHERE t.run_id=${run} AND t.tip_id=${numericId(id)} FOR UPDATE OF t`;
      if (!tip || tip.status === 'deleted') throw fail(404, '提示不存在');
      if (tip.status === 'hidden') throw fail(409, '该提示当前不可操作');
      if (tip.chart_status !== 'active') throw fail(410, '谱面当前不可用');
      if (String(tip.author_user_id) === String(user)) throw fail(403, '不能给自己的提示标记有帮助');
      if (enabled)
        await sql`INSERT INTO ugc.chart_tip_helpful(run_id,tip_id,user_id)
        VALUES(${run},${id},${user}) ON CONFLICT DO NOTHING`;
      else
        await sql`DELETE FROM ugc.chart_tip_helpful WHERE run_id=${run} AND tip_id=${id} AND user_id=${user}`;
      const [count] =
        await sql`SELECT count(*)::int AS n FROM ugc.chart_tip_helpful WHERE run_id=${run} AND tip_id=${id}`;
      return { tipId: String(id), enabled, helpfulCount: Number(count.n) };
    });
  },
};
