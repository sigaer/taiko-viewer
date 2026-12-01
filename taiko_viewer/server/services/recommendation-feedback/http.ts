import {
  defineEventHandler,
  getHeader,
  getQuery,
  getRequestURL,
  getRouterParam,
  readBody,
  setHeader,
  type H3Event
} from 'h3';
import { parseCommand } from './command.ts';
import { portfolioFailure } from '../recommendation-portfolio/catalog.ts';
import type { feedbackRequest } from './index.ts';

export function feedbackHandler(
  kind: 'feedback' | 'attempt' | 'review',
  write: boolean,
  requireUser: (e: H3Event) => Promise<{ id: number }>,
  request: typeof feedbackRequest
) {
  return defineEventHandler(async (event) => {
    setHeader(event, 'Cache-Control', 'private, no-store');
    setHeader(event, 'Vary', 'Cookie');
    const user = await requireUser(event);
    const batch = getRouterParam(event, 'batchId') ?? '',
      action = getRouterParam(event, 'actionId');
    if (
      Object.keys(getQuery(event)).length ||
      !/^[a-f0-9]{32}$/.test(batch) ||
      (write && !/^[a-f0-9]{64}$/.test(action ?? ''))
    )
      throw portfolioFailure(400, 'INVALID_REQUEST');
    if (!write || kind === 'review') return request(user.id, batch, kind);
    if (getHeader(event, 'origin') !== getRequestURL(event).origin)
      throw portfolioFailure(403, 'INVALID_ORIGIN');
    if (getHeader(event, 'content-type')?.split(';')[0] !== 'application/json')
      throw portfolioFailure(415, 'JSON_REQUIRED');
    return request(user.id, batch, kind, action, parseCommand(kind, await readBody(event)));
  });
}
