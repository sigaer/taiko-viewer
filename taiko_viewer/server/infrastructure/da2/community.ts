import {command} from './commands.ts';
import type { SectionRow } from '../../internal/forum/shared.ts';
import type { ResolvedUgcChart } from '../../services/ugc/chart.ts';
import { numericId, transaction } from './connection.ts';

export function sections() {
  return transaction('community', async (sql, run): Promise<SectionRow[]> => {
    const rows = await sql`SELECT s.id,s.slug,s.name,s.description,s.icon,s.accent_color,s.sort_order,
      count(DISTINCT t.id)::int AS threads,count(p.id)::int AS posts,
      (count(DISTINCT t.id) FILTER (WHERE t.is_featured))::int AS featured
      FROM community.forum_sections s LEFT JOIN community.forum_threads t
        ON t.run_id=s.run_id AND t.section_id=s.id AND t.status='published'
      LEFT JOIN community.forum_posts p ON p.run_id=t.run_id AND p.thread_id=t.id AND p.status='published'
      WHERE s.run_id=${run} GROUP BY s.run_id,s.id ORDER BY s.sort_order,s.id`;
    return rows.map((row) => ({
      id: numericId(row.id),
      slug: row.slug,
      name: row.name,
      description: row.description,
      icon: row.icon,
      accent_color: row.accent_color,
      sort_order: row.sort_order,
      threadCount: row.threads,
      postCount: row.posts,
      featuredThreadCount: row.featured,
    }));
  });
}

export function lookupChart(song: number, difficulty: number) {
  return transaction('ugc', async (sql, run): Promise<ResolvedUgcChart | null> => {
    const [chart] = await sql`SELECT chart_id,song_id,difficulty_code,source_key,catalog_revision,status
      FROM ugc.ugc_charts WHERE run_id=${run} AND song_id=${numericId(song)}
        AND difficulty_code=${difficulty} ORDER BY chart_id LIMIT 1`;
    return chart
      ? {
          chartId: numericId(chart.chart_id),
          songId: chart.song_id,
          difficultyCode: chart.difficulty_code,
          sourceKey: chart.source_key,
          catalogRevision: chart.catalog_revision,
          status: chart.status,
        }
      : null;
  });
}

async function serializeProfile(sql: import('./connection.ts').Tx, run: string, user: number) {
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${run + '/forum/' + numericId(user)},0))`;
}

export const forum = {
  preferences(user: number, value?: boolean) {
    return transaction('community', async (sql, run) => {
      await serializeProfile(sql, run, user);
      if (value !== undefined) {
        await sql`INSERT INTO community.forum_user_profiles(run_id,partition_key,user_id,record_history_enabled)
          VALUES(${run},'runtime',${user},${value}) ON CONFLICT(run_id,user_id)
          DO UPDATE SET record_history_enabled=excluded.record_history_enabled,updated_at=now()`;
      }
      const [row] = await sql`SELECT record_history_enabled FROM community.forum_user_profiles
        WHERE run_id=${run} AND user_id=${user}`;
      return { recordHistoryEnabled: row?.record_history_enabled ?? true };
    });
  },
  clear(user: number) {
    return transaction('community', async (sql, run) => {
      await serializeProfile(sql, run, user);
      await sql`DELETE FROM community.forum_thread_history WHERE run_id=${run} AND user_id=${user}`;
    });
  },
  view(user: number, thread: number) {
    return transaction('community', async (sql, run) => {
      await serializeProfile(sql, run, user);
      const result =
        await sql`INSERT INTO community.forum_thread_history(run_id,partition_key,user_id,thread_id,viewed_at)
        SELECT ${run},'runtime',${user},${numericId(thread)},clock_timestamp()
        WHERE NOT EXISTS (SELECT FROM community.forum_user_profiles WHERE run_id=${run} AND user_id=${user}
          AND NOT record_history_enabled)
        ON CONFLICT(run_id,user_id,thread_id) DO UPDATE SET viewed_at=excluded.viewed_at`;
      if (!result.count) return;
      await sql`DELETE FROM community.forum_thread_history WHERE run_id=${run} AND user_id=${user}
        AND id IN (SELECT id FROM community.forum_thread_history WHERE run_id=${run} AND user_id=${user}
        ORDER BY viewed_at DESC,id DESC OFFSET 500)`;
    });
  },
  feedback(user: number, content: string, contact: string, version: string, platform: string, request?:unknown) {
    const insert = async (sql: import('./connection.ts').Tx, run:string) => {
      const inserted = await sql`INSERT INTO community.forum_feedback(run_id,partition_key,user_id,content,contact,app_version,platform)
        VALUES (${run},'runtime',${numericId(user)},${content},${contact || null},${version || null},${platform || null})`;
      if (inserted.count !== 1) throw Error('Feedback was not recorded');
      return 1;
    };
    if(request===undefined)return transaction('community',insert);
    return command('community',user,request,'feedback',[content,contact,version,platform],insert);
  },
};
