import { catalogDataset, publishedId, publishedSong } from '../../infrastructure/da2/catalog.ts';
import type {
  HomeContentPayload,
  RatingContentItem,
  SongCatalogItem,
  SongCatalogPayload,
  SongDetailPayload
} from "~/types/content";
import { getSongBranchAudioVariants } from "./songBranchAudio";
import { getSongTjaBundleUrl } from "./songTjaBundle";
import { getSongAliasIndex } from "./songAliases";
import { matchSongs, orderMatches } from "./songSearch";
import { regionalShelf, regionalSong, type ArcadeRegion } from '../../../utils/arcadeRegion.ts';
import { openDayParts } from "../../../utils/openDay.ts";
import { createHash } from "node:crypto";

const parseOpenDay = (input?: string) => {
  const parts = openDayParts(input);
  return parts ? new Date(parts.year, parts.month - 1, parts.day).getTime() : 0;
};

export const getSongCatalog = async () => {
  return (await catalogDataset<SongCatalogItem>("song_data.json",16*1024*1024,10000)).rows;
};

type SongIndex = { list: SongCatalogItem[]; map: ReadonlyMap<number, SongCatalogItem> };
let indexed: SongIndex | undefined;

export async function getIndexedSongCatalog(): Promise<SongIndex> {
  const list = await getSongCatalog();
  if (indexed?.list === list) return indexed;
  const map = new Map<number, SongCatalogItem>();
  for (const song of list) {
    map.set(Number(song.id), song);
    for (const id of song.legacy_ids || []) map.set(Number(id), song);
  }
  return indexed = { list, map };
}

export const findCatalogSong = async (id: number) => (await publishedSong(id)).song;

export const resolveCatalogSongId = async (id: number) => publishedId(id);

let ratingSlice: { source: RatingContentItem[]; rows: RatingContentItem[] } | undefined;

export const getRatingEntries = async () => {
  // Ordinal zero is the dataset metadata, followed by the ordered song records.
  const data = await catalogDataset<RatingContentItem>("rating_structured_with_ids.json",64*1024*1024,100000);
  if (ratingSlice?.source !== data.rows) ratingSlice = { source: data.rows, rows: data.rows.slice(1) };
  return ratingSlice.rows;
};

function chartNotes(song: SongCatalogItem | undefined, level: number, combo: unknown) {
  const rated = Number(combo);
  if (Number.isSafeInteger(rated) && rated > 0) return rated;
  const notes = Number(song?.max_combo?.[level - 1]);
  const stars = Number(song?.[`level_${level}` as keyof SongCatalogItem]);
  return stars > 0 && Number.isSafeInteger(notes) && notes > 0 ? notes : undefined;
}

export async function getScoreChart(id: number, level: number) {
  const { song, ratingEntries } = await publishedSong(id, true);
  const songNo = Number(song?.id ?? id);
  const entry = ratingEntries.find(row => Number(row.id) === songNo && Number(row.level) === level);
  const meta = song ?? undefined;
  return { songNo, meta, notes: chartNotes(meta, level, entry?.combo) };
}

export async function getImportCatalog() {
  const [catalog, rows] = await Promise.all([getIndexedSongCatalog(), getRatingEntries()]);
  const combos = new Map(rows.map(row => [`${row.id}:${row.level}`, row.combo]));
  return {
    ...catalog,
    notes: (id: number, level: number) => chartNotes(catalog.map.get(id), level, combos.get(`${id}:${level}`))
  };
}

export const getSongCatalogPayload = async (shelfStatus?: number, region: ArcadeRegion = "cn"): Promise<SongCatalogPayload> => {
  const songs = await getSongCatalog();
  const filtered =
    shelfStatus === undefined
      ? songs
      : songs.filter((song) => regionalShelf(song, region) === shelfStatus);
  return { songs: filtered.map(song => regionalSong(song, region)) };
};

let serialized: { songs: SongCatalogItem[]; body: string; etag: string } | undefined;

/** The full catalogue is several MB: serialize it once per published revision and let clients revalidate it. */
export const getSerializedSongCatalog = async () => {
  const songs = await getSongCatalog();
  if (serialized?.songs !== songs) {
    const body = JSON.stringify({ songs } satisfies SongCatalogPayload);
    serialized = { songs, body, etag: `W/"songs-${createHash("sha256").update(body).digest("hex").slice(0, 24)}"` };
  }
  return serialized;
};

type SongCatalogPageOptions = {
  region?: ArcadeRegion;
  shelfStatus?: number;
  keyword?: string;
  page?: number;
  pageSize?: number;
  sort?: "catalog" | "open-day-desc";
};

const categorySearchAliases: Record<string, string> = {
  南梦宫原创音乐: "ナムコオリジナル",
  流行音乐: "ポップス",
  儿童音乐: "キッズ",
  古典音乐: "クラシック",
  综合音乐: "バラエティ",
  游戏音乐: "ゲームミュージック",
  博歌乐音乐: "ボーカロイド",
  动漫音乐: "アニメ"
};

const toSongListItem = (song: SongCatalogItem): SongCatalogItem => ({
  id: Number(song.id),
  song_name: String(song.song_name || ""),
  song_name_jp: song.song_name_jp ? String(song.song_name_jp) : undefined,
  open_day: song.open_day ? String(song.open_day) : undefined,
  type: String(song.type || ""),
  bpm: song.bpm === undefined || song.bpm === null ? undefined : String(song.bpm),
  shelf_status: song.shelf_status,
  region_status: song.region_status,
  level_1: song.level_1,
  level_2: song.level_2,
  level_3: song.level_3,
  level_4: song.level_4,
  level_5: song.level_5
});

export const getSongCatalogPagePayload = async (options: SongCatalogPageOptions) => {
  const songs = await getSongCatalog();
  const page = Math.max(1, Math.floor(Number(options.page) || 1));
  const pageSize = Math.min(60, Math.max(12, Math.floor(Number(options.pageSize) || 24)));
  const keyword = String(options.keyword || "").trim();

  const region = options.region ?? "cn";
  let filtered = songs.filter(
    (song) => options.shelfStatus === undefined || regionalShelf(song, region) === options.shelfStatus
  );

  if (options.sort === "open-day-desc") {
    filtered = [...filtered].sort((a, b) => {
      const dateDiff = parseOpenDay(b.open_day) - parseOpenDay(a.open_day);
      return dateDiff || Number(b.id || 0) - Number(a.id || 0);
    });
  }

  // Keyword: titles, id and category names as before, plus song aliases (alias-only matches carry `matchedAlias`).
  // Catalogue order ranks exact > prefix > substring > alias; an explicit date sort keeps the date order and lists
  // alias-only matches after the direct ones.
  const matches = keyword
    ? orderMatches(
        matchSongs(filtered, keyword, await getSongAliasIndex(), (song) => [
          song.type,
          categorySearchAliases[String(song.type || "")]
        ]),
        options.sort === "open-day-desc" ? "direct-first" : "relevance"
      )
    : filtered.map((song) => ({ song, matchedAlias: undefined }));

  const start = (page - 1) * pageSize;
  return {
    total: matches.length,
    page,
    pageSize,
    songs: matches.slice(start, start + pageSize).map(({ song, matchedAlias }) =>
      ({ ...toSongListItem(regionalSong(song, region)), ...(matchedAlias ? { matchedAlias } : {}) })
    )
  };
};

export const getSongDetailPayload = async (songId: number): Promise<SongDetailPayload> => {
  const { song, ratingEntries } = await publishedSong(songId, true);
  const id = Number(song?.id ?? songId);
  const [branchAudioVariants, tjaBundleUrl] = await Promise.all([
    getSongBranchAudioVariants(id),
    getSongTjaBundleUrl(song)
  ]);
  return { song, ratingEntries, branchAudioVariants, tjaBundleUrl };
};

export const getHomeContent = async (region: ArcadeRegion = "cn"): Promise<HomeContentPayload> => {
  const songs = await getSongCatalog();
  const latestSongs = [...songs]
    .filter((song) => regionalShelf(song, region) === 0)
    .sort((a, b) => {
      const dateDiff = parseOpenDay(b.open_day) - parseOpenDay(a.open_day);
      if (dateDiff !== 0) return dateDiff;
      return Number(b.id || 0) - Number(a.id || 0);
    })
    .slice(0, 6).map(song => regionalSong(song, region));
  return { latestSongs };
};
