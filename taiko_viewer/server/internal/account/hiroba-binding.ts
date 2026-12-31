import { randomInt } from 'node:crypto';
import { createError, type H3Event } from 'h3';
import { createMemoryRateLimiter } from '../../utils/rate-limit.ts';

// Donder names allow up to five hiragana. Avoid small kana and punctuation.
const syllables = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん';
export const temporaryDonderName = () => Array.from({ length: 5 }, () => syllables[randomInt(syllables.length)]).join('');

export function hirobaCard(value: unknown) {
  const card = typeof value === 'string' ? value.normalize('NFKC').trim().replace(/[ -]/g, '') : '';
  if (!/^[0-9]{12}$/.test(card) || !/[1-9]/.test(card)) throw createError({ statusCode: 400, statusMessage: 'hiroba-invalid-card' });
  return card;
}

const limit = createMemoryRateLimiter({ windowMs: 60_000, limit: 6, maxBuckets: 5000, message: 'hiroba-busy' });
export function checkHirobaRate(event: H3Event, userId: number) {
  limit(event, String(userId));
}
