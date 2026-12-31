import { accountRegion, regionalShelf, regionalLevel, type ArcadeSong, type ArcadeRegion } from '../../../utils/arcadeRegion.ts';
import { createHash } from 'node:crypto';
import { createError } from 'h3';
import { PORTFOLIO_MODULES, type BotPortfolioCard, type BotPortfolioSnapshot, type PortfolioCard, type PortfolioModules } from '../../../types/recommendation-portfolio.ts';

export type PortfolioCatalogSong = ArcadeSong & { id: number; shelf_status?: unknown; song_name?: unknown; song_name_jp?: unknown;
  level_1?: unknown; level_2?: unknown; level_3?: unknown; level_4?: unknown; level_5?: unknown };
const star = (song: PortfolioCatalogSong, course: number) => song[`level_${course}` as keyof PortfolioCatalogSong];
export const portfolioFailure = (statusCode: number, code: string, state = 'unavailable') =>
  createError({ statusCode, statusMessage: 'portfolio-' + state, data: { code, state } });

export function catalogView(catalog: PortfolioCatalogSong[], source?: string | null, preferred?: ArcadeRegion) {
  if (!Array.isArray(catalog) || !catalog.length || catalog.length > 100_000) throw portfolioFailure(503, 'CATALOG_UNAVAILABLE');
  const songs = new Map<number, PortfolioCatalogSong>();
  const hash = createHash('sha256');
  const region = accountRegion(source ?? undefined, preferred);
  for (const raw of catalog) {
    const song = raw.arcade_availability || region !== 'cn' ? { ...raw, shelf_status: regionalShelf(raw, region) } : raw;
    if (song !== raw && song.shelf_status === 0) {
      for (const i of [1,2,3,4,5] as const) song[`level_${i}`] = regionalLevel(raw, i, region);
    }
    const id = Number(song.id);
    if (!Number.isSafeInteger(id) || id < 1 || songs.has(id)) throw portfolioFailure(503, 'CATALOG_UNAVAILABLE');
    songs.set(id, song);
    hash.update(JSON.stringify([id, song.shelf_status ?? 0, song.song_name, song.song_name_jp,
      ...[1, 2, 3, 4, 5].map(course => star(song, course))]) + '\n');
  }
  return { songs, revision: hash.digest('hex') };
}

const difficulty = ['简单', '普通', '困难', '鬼', '里'];
export function catalogCard(card: BotPortfolioCard, songs: Map<number, PortfolioCatalogSong>, locale?: string): PortfolioCard {
  const match = /^song:([1-9][0-9]*):course:([1-5])$/.exec(card.chartId);
  const songId = Number(match?.[1]), course = Number(match?.[2]) as PortfolioCard['course'];
  const song = songs.get(songId);
  if (!match || !Number.isSafeInteger(songId) || !song || Number(song.shelf_status ?? 0) !== 0 ||
      Number(star(song, course)) !== card.stars || card.stars <= 0 || difficulty[course - 1] !== card.difficulty) {
    throw portfolioFailure(409, 'CATALOG_MISMATCH', 'changed');
  }
  // Schema validation rejects extra properties before this explicit public projection.
  return { actionId: card.actionId, chartId: card.chartId, songId, course,
    title: locale === "ja" && typeof song.song_name_jp === "string" && song.song_name_jp.trim() ? song.song_name_jp : card.title,
    difficulty: card.difficulty, stars: card.stars, lines: [...card.lines], module: card.module, kind: card.kind,
    status: card.status, goal: card.goal, currentScore: card.currentScore, target: card.target,
    scoreGap: card.scoreGap, challenge: card.challenge, trainingStage: card.trainingStage };
}

export function catalogModules(snapshot: BotPortfolioSnapshot, songs: Map<number, PortfolioCatalogSong>, locale?: string): PortfolioModules {
  const result = {} as PortfolioModules;
  for (const module of PORTFOLIO_MODULES) result[module] = snapshot.modules[module].map(card => catalogCard(card, songs, locale));
  return result;
}
