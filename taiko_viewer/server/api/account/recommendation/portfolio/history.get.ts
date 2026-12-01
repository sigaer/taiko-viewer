import { requireAccountUser } from '~/server/utils/account';
import { savedBatches } from '~/server/services/recommendation-feedback';
export default defineEventHandler(async event => {
  setHeader(event,'Cache-Control','private, no-store');
  setHeader(event,'Vary','Cookie');
  const user = await requireAccountUser(event);
  if (Object.keys(getQuery(event)).length) throw createError({statusCode:400});
  return savedBatches(user.id);
});
