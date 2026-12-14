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
