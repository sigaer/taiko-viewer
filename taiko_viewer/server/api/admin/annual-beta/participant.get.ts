import { getQuery, createError, setHeader } from 'h3';
import { requireBetaAdmin, betaParticipant } from '~/server/services/annual-beta/admin';

export default defineEventHandler(async event => {
  await requireBetaAdmin(event);
  setHeader(event, 'Cache-Control', 'private, no-store');
  const id = String(getQuery(event).id || '');
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))
    throw createError({ statusCode: 400, statusMessage: 'Invalid participant' });
  return betaParticipant(id);
});
