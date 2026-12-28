import { defineEventHandler, sendStream, setHeader } from 'h3';
import { requireAccountUser } from '~/server/utils/account/auth';
import { resolveTicketId } from '~/server/infrastructure/da2/tickets';
import { openTicketAttachment } from '~/server/services/support/attachment';
import { setPrivateNoStore } from '~/server/utils/cache-policy';

export default defineEventHandler(async event => {
  setPrivateNoStore(event);
  const user = await requireAccountUser(event);
  const id = await resolveTicketId(event.context.params?.id, user.id, false);
  const { file, size } = await openTicketAttachment(id, user.id);
  setHeader(event, 'Content-Type', 'application/zip');
  setHeader(event, 'Content-Length', size);
  setHeader(event, 'Content-Disposition', 'attachment; filename="viewer-support.zip"');
  setHeader(event, 'X-Content-Type-Options', 'nosniff');
  setHeader(event, 'Cross-Origin-Resource-Policy', 'same-origin');
  return sendStream(event, file.createReadStream({ autoClose: true }));
});
