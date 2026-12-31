import type { NitroApp } from 'nitropack/types';
import { isError, setResponseHeader } from 'h3';
import { publicFailure } from '../internal/i18n/failure.ts';
import { createServerMessageTranslator } from '../utils/server-messages';

// Nitro runs error hooks before serializing an H3 response, including failures
// on image endpoints whose clients read the JSON body from a Blob.
export default defineNitroPlugin((app: NitroApp) => {
  app.hooks.hook('error', (error, { event, tags }) => {
    if (!event || !Array.isArray(tags) || !tags.includes('request') || event.handled || !isError(error) || error.unhandled
      || !/^\/api\/(account|admin|content|forum|support|tools|developer|alias-log|bilibili)(?:[/?]|$)/.test(event.path)) return;
    const raw = /[一-鿿]/.test(error.message || '') ? error.message : error.statusMessage || error.message;
    if (!raw) return;
    const { locale, t } = createServerMessageTranslator(event);
    const localized = publicFailure(raw, error.statusCode, locale, t);
    if (raw === localized) return;
    if (/^hiroba-[a-z-]+$/.test(raw) && error.data == null) error.data = { code: raw };
    error.message = localized;
    error.statusMessage = localized;
    setResponseHeader(event, 'Cache-Control', 'private, no-store');
  });
});
