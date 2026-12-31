import type { SongCatalogItem } from '../types/content.ts';

export const arcadeRegions = ['cn', 'jp', 'asia', 'kr'] as const;
export type ArcadeRegion = typeof arcadeRegions[number];
export type ArcadeStatus = 'available' | 'candidate' | 'unavailable' | 'restricted' | 'unknown' | 'other';
export const isArcadeRegion = (region: unknown): region is ArcadeRegion =>
  arcadeRegions.some(value => value === region);
export const arcadeRegion = (region: unknown): ArcadeRegion => isArcadeRegion(region) ? region : 'cn';
export const accountRegion = (source?: string, preferred?: ArcadeRegion): ArcadeRegion =>
  source === 'hiroba' ? (preferred === 'asia' || preferred === 'kr' ? preferred : 'jp')
    : source === 'manual' ? preferred ?? 'cn' : 'cn';

export type ArcadeSong = { shelf_status?: unknown; arcade_availability?: SongCatalogItem['arcade_availability'] };

// shelf_status records the mainland catalogue. Overseas evidence is published
// separately. Unknown and region-blocked charts must never count as playable.
export function regionalStatus(song: ArcadeSong, region: ArcadeRegion): ArcadeStatus {
  if (Number(song.shelf_status) === 2) return 'other';
  if (region === 'cn') {
    const cn = song.arcade_availability?.cn;
    if (cn?.status === 'unknown' || cn?.freshness === 'unavailable') return 'unknown';
    if (cn?.status === 'absent') return 'unavailable';
    if (cn?.status === 'not_applicable') return 'other';
    return Number(song.shelf_status ?? 0) === 0 ? 'available' : 'unavailable';
  }
  const proof = song.arcade_availability?.overseas;
  if (proof?.status === 'not_applicable') return 'other';
  if (!proof || proof.source !== 'https://taiko.wiki/api/song' || !proof.snapshot_sha256
      || !['live', 'cache'].includes(proof.freshness ?? '')) return 'unknown';
  if (proof.status === 'removed_candidate') return 'unavailable';
  if (proof.status !== 'available_candidate' || !Array.isArray(proof.matches)) return 'unknown';
  const live = proof.matches.filter(m => m.accepted === true && m.isDeleted === 0);
  if (!live.length || !Object.values(proof.levels ?? {}).some(validStar)) return 'unknown';
  if (region === 'jp') return 'candidate';
  const allowed = live.some(m => m.isAsiaBanned === 0 && (region !== 'kr' || m.isKrBanned === 0));
  if (allowed) return 'candidate';
  return live.every(m => m.isAsiaBanned === 1 || (region === 'kr' && m.isKrBanned === 1)) ? 'restricted' : 'unknown';
}

export function regionalShelf(song: ArcadeSong, region: ArcadeRegion): 0 | 1 | 2 {
  const status = regionalStatus(song, region);
  return status === 'other' ? 2 : status === 'candidate' || status === 'available' ? 0 : 1;
}

function validStar(value: unknown) {
  return (typeof value === "string" || typeof value === "number") && /^(?:[1-9]|10)$/.test(String(value));
}

export function regionalLevel(song: ArcadeSong, difficulty: number, region: ArcadeRegion) {
  const field = `level_${difficulty}` as keyof SongCatalogItem;
  const levels = region === 'cn' ? song.arcade_availability?.cn?.levels : song.arcade_availability?.overseas?.levels;
  if (levels && (region === 'cn' ? regionalStatus(song, region) === 'available' : regionalStatus(song, region) === 'candidate')) {
    const star = levels?.[String(difficulty)];
    return validStar(star) ? star : '-';
  }
  return (song as SongCatalogItem)[field] as number | string | undefined;
}

/** Only project a copy for the requested region. Never modify a frozen release or stored scores. */
export function regionalSong(song: SongCatalogItem, region: ArcadeRegion): SongCatalogItem {
  if (region === 'cn' && !song.arcade_availability?.cn) return song;
  const status = regionalStatus(song, region);
  const result: SongCatalogItem = { ...song, shelf_status: regionalShelf(song, region), region_status: status };
  if (result.shelf_status === 0) {
    for (const i of [1,2,3,4,5] as const) result[`level_${i}`] = regionalLevel(song, i, region);
  }
  return result;
}
