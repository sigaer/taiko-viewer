import { createError } from 'h3';
import { checkOfficialTitles } from '../../infrastructure/da2/title-refresh.ts';
import { catalogDataset } from '../../infrastructure/da2/catalog.ts';
import type { TitlesPagePayload } from "~/types/content";
import { getLocalTitleDetails, mergeOfficialTitleDetails } from "./titleDetails.ts";

// The center owns upstream authentication, full pagination and last-good cache.
// Both this page and Bot queries consume that same official catalog.
export const getOfficialTitlesContent = async (): Promise<TitlesPagePayload> => {
  await checkOfficialTitles();
  type Title = {id?: number; uid: number; name: string; rarity: number; subtitle?: string};
  try {
    const { rows } = await catalogDataset<{titles: Title[]}>('title_catalog_cache.json', 16 * 1024 * 1024, 1);
    const titles = rows[0].titles.map(row => ({
      id: Number(row.id ?? row.uid), name: row.name, rarity: Number(row.rarity),
      condition: String(row.subtitle || '').trim().replace(/^[?？\s]+$/u, ''), songIds: []
    }));
    if (!titles.length || titles.some(t => !t.name || !Number.isInteger(t.id) || !Number.isInteger(t.rarity)))
      throw Error('Invalid official title catalog');
    return { titles, total: titles.length };
  } catch (cause) {
    throw createError({ statusCode: 503, statusMessage: '官方称号目录暂不可用', cause });
  }
};

export const getTitlesPageContent = async (): Promise<TitlesPagePayload> => {
  const [official, local] = await Promise.all([getOfficialTitlesContent(), getLocalTitleDetails()]);
  return mergeOfficialTitleDetails(official, local);
};
