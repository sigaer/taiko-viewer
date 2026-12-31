import sharp from 'sharp';
import type { HirobaBrowserExport } from '../../../utils/hirobaBrowserExport.ts';
import type { LegacyScorePayload } from '../../domain/score-read-contract.ts';

function label(value: unknown, limit: number) {
  return typeof value === 'string' && value.length <= limit && !/\p{Cc}/u.test(value) ? value.trim() : '';
}

async function cleanPng(value: unknown) {
  if (typeof value !== 'string' || value.length > 262144 || !value.startsWith('iVBORw0KGgo')) return;
  try {
    const image = sharp(Buffer.from(value, 'base64'), {limitInputPixels: 1024 * 320});
    const {format,width,height,pages} = await image.metadata();
    if (format !== 'png' || (pages || 1) > 1 || !width || !height
        || width < 16 || height < 8 || width > 1024 || height > 320) return;
    const png = await image.png().toBuffer();
    if (png.length <= 196608) return png.toString('base64');
  } catch { /* Ignore malformed optional artwork. */ }
}

// The caller verifies ownership and the card number. Only display data is importable.
export async function mergeHirobaProfile(data: LegacyScorePayload, input: HirobaBrowserExport) {
  const previous = data.profile || {};
  const captured = Date.parse(input.exportedAt);
  const synced = String(data._meta?.synced_at || '');
  const lastSync = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(synced) ? Date.parse(synced + '+08:00') : Date.parse(synced);
  if (Math.max(Number(previous.hirobaProfileAt || 0), lastSync || 0) >= captured) return false;
  const nickname = label(input.nickname, 64);
  const title = label(input.title, 128);
  if (!nickname && !title) return false;
  const costume = {...previous.gameCostume as Record<string, unknown>};
  const profile: Record<string, unknown> = {...previous, gameCostume:costume};
  if (nickname) profile.mydon_name = costume.mydon_name = nickname;
  if (title && title !== costume.title) {
    costume.title = title;
    costume.titleplate_id = 0;
    delete costume.hirobaPlate;
  }
  const [plate, dan] = await Promise.all([cleanPng(input.art?.plate),cleanPng(input.art?.dan)]);
  if (plate && title) costume.hirobaPlate = plate;
  if (dan) costume.hirobaDan = dan;
  else if (input.art?.dan === null) delete costume.hirobaDan;
  if (JSON.stringify(profile) === JSON.stringify(previous)) return false;
  data.profile = {...profile, _source:'hiroba', hirobaProfileAt:captured};
  return true;
}
