import {createError} from 'h3';
import {identity} from './identity.ts';
import {numericId, transaction} from './connection.ts';
import type {UgcOperationsWindow} from '../../../types/ugc.ts';

export function operatorAccount(id: number, username: string) {
  return transaction('identity', async (sql, run) => {
    const [row] = await sql`SELECT id FROM identity.web_user_accounts
      WHERE run_id=${run} AND (id=${numericId(id)} OR username=${username})
      ORDER BY (id=${id}) DESC LIMIT 1`;
    return row ? numericId(row.id) : null;
  });
}

export async function moderationHistory(limit: number) {
  const rows = await transaction('ugc', (sql, run) => sql`
    SELECT id, target_type AS "targetType", target_id AS "targetId", action, reason,
      created_at AT TIME ZONE 'Asia/Shanghai' AS "createdAt", operator_user_id::text AS operator
    FROM ugc.chart_ugc_moderation_logs WHERE run_id=${run}
    ORDER BY created_at DESC,id DESC LIMIT ${limit}`);
  const users = await identity.publicProfiles(rows.flatMap(r => r.operator ? [r.operator] : []));
  return rows.map(row => ({
    id: String(row.id), targetType: row.targetType, targetId: String(row.targetId),
    action: row.action, reason: row.reason, createdAt: row.createdAt.toISOString(),
    operatorDeleted: !users.has(row.operator),
    operatorDisplayName: users.get(row.operator)?.displayName || '已注销管理员'
  }));
}

type PendingReport = {
  reportId: string;
  reason: string;
  reportStatus: string;
  createdAt: Date;
  tipId: string;
  author: string | null;
  body: string;
  tipStatus: string;
  verifiedPlay: boolean;
  chartId: string;
  songId: number;
  difficultyCode: number;
  reportCount: string;
  firstReportAt: Date;
  latestReportAt: Date;
  helpfulCount: string;
};

export async function pendingReports() {
  const rows = await transaction('ugc', async (sql, run) => {
    return sql<PendingReport[]>`SELECT r.report_id AS "reportId", r.reason, r.status AS "reportStatus",
        r.created_at AT TIME ZONE 'Asia/Shanghai' AS "createdAt", t.tip_id AS "tipId",
        t.author_user_id::text AS author, t.body_text AS body,t.status AS "tipStatus",
        t.verified_play AS "verifiedPlay", t.chart_id AS "chartId", c.song_id AS "songId",
        c.difficulty_code AS "difficultyCode", a.total AS "reportCount",
        a.first_date AT TIME ZONE 'Asia/Shanghai' AS "firstReportAt",
        a.last_date AT TIME ZONE 'Asia/Shanghai' AS "latestReportAt",
        (SELECT count(*) FROM ugc.chart_tip_helpful h WHERE h.run_id=r.run_id AND h.tip_id=r.tip_id) AS "helpfulCount"
      FROM ugc.chart_tip_reports r JOIN ugc.chart_tips t USING(run_id,tip_id)
      JOIN ugc.ugc_charts c USING(run_id,chart_id)
      JOIN (SELECT run_id,tip_id,count(*) total,min(created_at) first_date,max(created_at) last_date
        FROM ugc.chart_tip_reports WHERE run_id=${run} GROUP BY run_id,tip_id) a USING(run_id,tip_id)
      WHERE r.run_id=${run} AND r.status='pending' ORDER BY r.created_at,r.report_id`;
  });
  const users=await identity.publicProfiles(rows.flatMap(r=>r.author?[r.author]:[]));
  return rows.map(row => ({ ...row, ...(row.author ? users.get(row.author) : undefined) }));
}

export function operationsStats(window: UgcOperationsWindow) {
  return transaction('ugc', async (sql,run) => {
    const buckets = await sql`WITH periods(label,since) AS (VALUES
          ('24h', now()-interval '24 hours'), ('7d', now()-interval '7 days'),
          ('30d',now()-interval '30 days'),('all','-infinity'::timestamptz)),
        events AS (
          SELECT 'diff' kind,created_at FROM ugc.chart_difficulty_votes WHERE run_id=${run}
          UNION ALL SELECT 'tag',created_at FROM ugc.chart_tag_votes WHERE run_id=${run}
          UNION ALL SELECT 'tip',created_at FROM ugc.chart_tips WHERE run_id=${run}
          UNION ALL SELECT 'help',created_at FROM ugc.chart_tip_helpful WHERE run_id=${run}
          UNION ALL SELECT 'report',created_at AT TIME ZONE 'Asia/Shanghai' FROM ugc.chart_tip_reports WHERE run_id=${run})
      SELECT label,count(*) FILTER(WHERE kind='diff')::int AS "difficultyVotes",
        count(*) FILTER(WHERE kind='tag')::int AS "tagVotes", count(*) FILTER(WHERE kind='tip')::int AS tips,
        count(*) FILTER(WHERE kind='help')::int AS helpful,count(*) FILTER(WHERE kind='report')::int AS reports
      FROM periods LEFT JOIN events ON created_at>=since GROUP BY label`;
    const periods=Object.fromEntries(buckets.map(({label,...data})=>[label,data]));
    const since = { '24h':'24 hours','7d':'7 days','30d':'30 days',all:null }[window];
    const [stats] = await sql`WITH cutoff AS (SELECT coalesce(now()-${since}::interval,'-infinity'::timestamptz) AS dt)
      SELECT
        (SELECT count(*) FROM ugc.ugc_charts WHERE run_id=${run} AND status='active') AS active,
        (SELECT count(*) FROM (SELECT chart_id FROM ugc.chart_difficulty_votes WHERE run_id=${run}
          UNION SELECT chart_id FROM ugc.chart_tag_votes WHERE run_id=${run}
          UNION SELECT chart_id FROM ugc.chart_tips WHERE run_id=${run}) u) AS any_ugc,
        (SELECT count(DISTINCT chart_id) FROM ugc.chart_difficulty_votes WHERE run_id=${run}) AS voted,
        (SELECT count(DISTINCT chart_id) FROM ugc.chart_tag_votes WHERE run_id=${run}) AS tagged,
        (SELECT count(DISTINCT chart_id) FROM ugc.chart_tips WHERE run_id=${run} AND status='active') AS tipped,
        (SELECT count(*) FROM ugc.chart_tips WHERE run_id=${run} AND status='active' AND created_at>=dt) AS tips,
        (SELECT count(*) FROM ugc.chart_tips WHERE run_id=${run} AND status='deleted' AND updated_at>=dt) AS deleted,
        (SELECT count(*) FROM ugc.chart_tips WHERE run_id=${run} AND status='hidden' AND updated_at>=dt) AS hidden,
        (SELECT count(*) FROM ugc.chart_tip_reports WHERE run_id=${run} AND status='pending' AND created_at AT TIME ZONE 'Asia/Shanghai'>=dt) AS pending,
        (SELECT count(*) FROM ugc.chart_tip_reports WHERE run_id=${run} AND status IN ('resolved','dismissed') AND resolved_at>=dt) AS resolved,
        (SELECT count(*) FROM ugc.chart_difficulty_votes WHERE run_id=${run} AND verified_play AND created_at>=dt) AS vd,
        (SELECT count(*) FROM ugc.chart_tag_votes WHERE run_id=${run} AND verified_play AND created_at>=dt) AS vg,
        (SELECT count(*) FROM ugc.chart_tips WHERE run_id=${run} AND verified_play AND created_at>=dt) AS vt,
        (SELECT count(DISTINCT user_id) FROM ugc.chart_tag_votes WHERE run_id=${run} AND created_at>=dt) AS authors,
        (SELECT count(DISTINCT tip_id) FROM ugc.chart_tip_helpful WHERE run_id=${run} AND created_at>=dt) AS liked,
        (SELECT count(DISTINCT tip_id) FROM ugc.chart_tip_reports WHERE run_id=${run} AND created_at AT TIME ZONE 'Asia/Shanghai'>=dt) AS reported
      FROM cutoff`;
    const topCharts = await sql`WITH events AS (
        SELECT chart_id FROM ugc.chart_difficulty_votes WHERE run_id=${run}
        UNION ALL SELECT chart_id FROM ugc.chart_tag_votes WHERE run_id=${run}
        UNION ALL SELECT chart_id FROM ugc.chart_tips WHERE run_id=${run})
      SELECT c.chart_id AS "chartId", c.song_id AS "songId", c.difficulty_code AS "difficultyCode",
        count(e.chart_id)::int AS contributions FROM ugc.ugc_charts c LEFT JOIN events e USING(chart_id)
      WHERE c.run_id=${run} AND c.status='active' GROUP BY c.chart_id,c.song_id,c.difficulty_code
      ORDER BY contributions DESC,c.chart_id LIMIT 10`;
    const difficultyDistribution = await sql`SELECT value,count(*)::int AS count FROM ugc.chart_difficulty_votes
      WHERE run_id=${run} GROUP BY value ORDER BY value`;
    const tagFrequency = await sql`SELECT t.slug,t.label_key AS "labelKey",count(*)::int AS count
      FROM ugc.chart_tag_votes v JOIN ugc.ugc_tags t USING(run_id,tag_id) WHERE v.run_id=${run}
      GROUP BY t.tag_id,t.slug,t.label_key ORDER BY count DESC,t.slug LIMIT 20`;
    const {difficultyVotes,tagVotes,helpful}=periods[window];
    return {periods,topCharts,difficultyDistribution,tagFrequency, difficultyVotes,tagVotes,helpful,
      chartCounts:[stats.active,stats.any_ugc,stats.voted,stats.tagged,stats.tipped].map(Number),
      activeTips:Number(stats.tips),deletedTips:Number(stats.deleted),hiddenTips:Number(stats.hidden),
      pendingReports:Number(stats.pending),resolvedReports:Number(stats.resolved),verifiedDifficulty:Number(stats.vd),
      verifiedTags:Number(stats.vg),verifiedTips:Number(stats.vt),tagContributors:Number(stats.authors),
      tipsWithHelpful:Number(stats.liked),tipsWithReports:Number(stats.reported)};
  });
}

export async function submitReport(userId:number, tipId:number, reason:string) {
  if (!(await identity.exists(userId))) throw createError({statusCode:401});
  return transaction('ugc',async(sql,run)=>{
    const [tip]=await sql`SELECT status FROM ugc.chart_tips WHERE run_id=${run} AND tip_id=${tipId} FOR UPDATE`;
    if (!tip || tip.status==='deleted') throw createError({statusCode:404,message:'提示不存在'});
    if (tip.status==='hidden') throw createError({statusCode:409,message:'该提示当前不可举报'});
    const inserted=await sql`INSERT INTO ugc.chart_tip_reports
      (run_id,partition_key,report_id,tip_id,reporter_user_id,reason,status,created_at)
      VALUES(${run},'runtime',nextval('ugc.report_seq'),${tipId},${userId},${reason},'pending',localtimestamp)
      ON CONFLICT(run_id,tip_id,reporter_user_id) DO NOTHING`;
    const [report]=await sql`SELECT report_id,status FROM ugc.chart_tip_reports
      WHERE run_id=${run} AND tip_id=${tipId} AND reporter_user_id=${userId}`;
    return {reportId:String(report.report_id),status:report.status,duplicate:inserted.count===0};
  });
}
