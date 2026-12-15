import { createError, defineEventHandler, isError, readBody, setResponseStatus } from 'h3';
import { requireBotService } from '../../../utils/account/manual';
import { createBotCustomTitle } from '../../../utils/admin/custom-titles';

function field(value: unknown) {
  if (value == null) return null;
  if (typeof value !== 'string' || [...value].length > 255 || value.includes('\0'))
    throw createError({statusCode:400, statusMessage:'Invalid title creator'});
  return value;
}

export default defineEventHandler(async event => {
  requireBotService(event);
  const body = await readBody(event);
  const id = field(body?.creatorId);
  if (!id?.trim()) throw createError({statusCode:400, statusMessage:'Missing title creator'});
  try {
    return await createBotCustomTitle({
      kind: 'bot-user', id, username: field(body.creatorName) || id,
      groupId: field(body.groupId), groupName: field(body.groupName)
    }, body);
  } catch (error) {
    if (!isError(error) || error.statusCode >= 500) throw error;
    setResponseStatus(event, error.statusCode);
    const message = error.statusMessage || error.message;
    return {ok:false, statusMessage: message === '该自定义称号已存在' ? '该自定义称号已存在，无需重复添加。' : message};
  }
});
