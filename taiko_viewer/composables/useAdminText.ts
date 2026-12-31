import japanese from '~/locales/admin.ja.json';

// Source text is the key for the separate, admin-only bundle. Parameters are
// inserted after translation, so data such as nicknames is never translated.
export function useAdminText() {
  const { locale } = useI18n();
  return (message: keyof typeof japanese, ...args: unknown[]) => {
    const template = locale.value === 'ja' ? japanese[message] : message;
    return template.replace(/\{(\d+)\}/g, (_, index) => String(args[Number(index)] ?? ''));
  };
}
