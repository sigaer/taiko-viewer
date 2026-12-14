import { numericId, transaction } from './connection.ts';
import type { ChartDifficultyVoteValue } from '../../../types/ugc.ts';

export function chartActivity() {
  return transaction('ugc', async (sql, run) => {
    const candidates = await sql`WITH activity AS (
    SELECT chart_id,user_id,created_at FROM ugc.chart_difficulty_votes WHERE run_id=${run}
    UNION ALL SELECT chart_id,user_id,created_at FROM ugc.chart_tag_votes WHERE run_id=${run}
    UNION ALL SELECT chart_id,author_user_id,created_at FROM ugc.chart_tips
      WHERE run_id=${run} AND status='active' AND author_user_id IS NOT NULL)
   SELECT c.chart_id,c.song_id,c.difficulty_code,max(activity.created_at) AT TIME ZONE 'Asia/Shanghai' AS at,
     count(DISTINCT activity.user_id)::int AS participants
   FROM ugc.ugc_charts c JOIN activity USING(chart_id) WHERE c.run_id=${run} AND c.status='active'
   GROUP BY c.chart_id,c.song_id,c.difficulty_code ORDER BY at DESC,c.chart_id DESC LIMIT 40`;
    const candidateRows = candidates.map((r) => ({
      chartId: numericId(r.chart_id),
      songId: numericId(r.song_id),
      difficultyCode: Number(r.difficulty_code),
      activityAt: r.at as Date,
      participantCount: Number(r.participants),
    }));
    const ids = candidateRows.map((r) => r.chartId);
    if (!ids.length) return { candidateRows, difficultyRows: [], tagRows: [], tipRows: [] };
    const difficulty =
      await sql`SELECT chart_id,value,verified_play FROM ugc.chart_difficulty_votes WHERE run_id=${run} AND chart_id IN ${sql(ids)}`;
    const tags =
      await sql`SELECT v.chart_id,t.slug,t.label_key,t.group_key,count(*)::int AS n,count(DISTINCT v.user_id)::int AS voters
    FROM ugc.chart_tag_votes v JOIN ugc.ugc_tags t USING(run_id,tag_id) WHERE v.run_id=${run} AND v.chart_id IN ${sql(ids)}
    AND t.status='active' GROUP BY v.chart_id,t.tag_id,t.slug,t.label_key,t.group_key`;
    const tips =
      await sql`SELECT t.chart_id,t.body_text,t.created_at AT TIME ZONE 'Asia/Shanghai' AS at,count(h.user_id)::int AS helpful
    FROM ugc.chart_tips t LEFT JOIN ugc.chart_tip_helpful h USING(run_id,tip_id)
    WHERE t.run_id=${run} AND t.chart_id IN ${sql(ids)} AND t.status='active'
    GROUP BY t.tip_id,t.chart_id,t.body_text,t.created_at ORDER BY helpful DESC,t.created_at DESC,t.tip_id DESC`;
    return {
      candidateRows,
      difficultyRows: difficulty.map((r) => ({
        chartId: numericId(r.chart_id),
        value: r.value as ChartDifficultyVoteValue,
        verifiedPlay: Number(r.verified_play),
      })),
      tagRows: tags.map((r) => ({
        chartId: numericId(r.chart_id),
        slug: String(r.slug),
        labelKey: String(r.label_key),
        groupKey: String(r.group_key),
        count: Number(r.n),
        voters: Number(r.voters),
      })),
      tipRows: tips.map((r) => ({
        chartId: numericId(r.chart_id),
        body: String(r.body_text),
        helpfulCount: Number(r.helpful),
        createdAt: r.at as Date,
      })),
    };
  });
}
