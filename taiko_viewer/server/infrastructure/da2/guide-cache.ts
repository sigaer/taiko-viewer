import {transaction} from './connection.ts';
import type {GuideTagItemsPayload} from '../../../types/content';

// A read miss asks the external guide for the same tag. A failed cache write
// cannot invalidate the usable response already in the page's memory cache.
export async function readGuideTag(key: string) {
  return transaction('admin', async (sql, run) => {
    const [row] = await sql`SELECT fetched_at,payload FROM admin.guide_tag_cache
      WHERE run_id=${run} AND cache_key=${key}`;
    return row ? {savedAt: new Date(row.fetched_at).toISOString(),data: row.payload as GuideTagItemsPayload} : null;
  }).catch(() => {
    console.warn('[guide] 攻略缓存读取失败，重新请求来源');
    return null;
  });
}

export async function saveGuideTag(key: string, payload: GuideTagItemsPayload, fetchedAt: number) {
  await transaction('admin', async (sql,run) => {
    await sql`INSERT INTO admin.guide_tag_cache AS t(run_id,cache_key,fetched_at,payload)
      VALUES (${run},${key},${new Date(fetchedAt)},${JSON.stringify(payload)}::text::jsonb)
      ON CONFLICT (run_id,cache_key) DO UPDATE
      SET fetched_at=EXCLUDED.fetched_at,payload=EXCLUDED.payload
      WHERE t.fetched_at<EXCLUDED.fetched_at`;
  }).catch(() => console.warn('[guide] 攻略已获取，持久化缓存写入失败'));
}
