import { viewerPreferences, type Presentation } from '../../internal/account/presentation.ts';
import { defineEventHandler, getQuery, getRouterParam, setHeader, type H3Event } from 'h3';
import { portfolioFailure } from './catalog.ts';

export function portfolioHandler(deps: {
  requireUser: (event: H3Event) => Promise<{ id: number }>;
  read: (userId: number, action?: { batchId: string; actionId: string }, preferences?: Presentation) => Promise<unknown>;
}, action = false) {
  return defineEventHandler(async event => {
    setHeader(event, 'Cache-Control', 'private, no-store');
    setHeader(event, 'Vary', 'Cookie');
    const user = await deps.requireUser(event);
    if (Object.keys(getQuery(event)).length) throw portfolioFailure(400, 'INVALID_REQUEST');
    if (!action) return deps.read(user.id, undefined, viewerPreferences(event));
    const batchId = getRouterParam(event, 'batchId') || '', actionId = getRouterParam(event, 'actionId') || '';
    if (!/^[a-f0-9]{32}$/.test(batchId) || !/^[a-f0-9]{64}$/.test(actionId)) throw portfolioFailure(400, 'INVALID_REQUEST');
    return deps.read(user.id, { batchId, actionId }, viewerPreferences(event));
  });
}
