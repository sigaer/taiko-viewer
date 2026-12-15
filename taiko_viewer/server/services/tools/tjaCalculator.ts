import { tjaCalculation } from '../../infrastructure/da2/tja.ts';
import { ratingInputs } from '../../infrastructure/da2/rating.ts';
import { createHash } from 'node:crypto';
import { createError } from 'h3';
import type { TjaResult } from '../../../types/tja-calculator';

const cache = new Map<string, { expires: number; result: TjaResult }>();
let active = false;
export const calculatorError = (code: string, statusCode = 422) => createError({ statusCode, statusMessage: 'TJA calculation failed', data: { code } });

export async function calculateTja(bytes: Buffer, encoding: string): Promise<TjaResult> {
  // The worker receives only public parameters. It has no database credentials.
  const header = JSON.stringify(await ratingInputs()) + '\n';
  const key = createHash('sha256').update(header).update(encoding).update(bytes).digest('hex');
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.result;
  if (active) throw calculatorError('busy', 503);
  active = true;
  try {
    // The socket-activated service owns isolation and execution limits.
    const result = await tjaCalculation(encoding, header, bytes)
      .then((stdout): TjaResult => {
        const data = JSON.parse(stdout);
        if (data?.error) throw calculatorError(data.error, data.error === 'timeout' ? 504 : 422);
        if (!Array.isArray(data?.charts) || !data.charts.length) throw Error('Invalid calculator response');
        return data;
      })
      .catch((error) => {
        if (error?.statusCode) throw error;
        throw calculatorError('unavailable', 503);
      });
    for (const [hash, entry] of cache) if (entry.expires <= Date.now()) cache.delete(hash);
    if (cache.size >= 16) cache.delete(cache.keys().next().value!);
    cache.set(key, { result, expires: Date.now() + 5 * 60_000 });
    return result;
  } finally { active = false; }
}
