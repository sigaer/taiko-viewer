type AdminApiFetchOptions = Parameters<typeof $fetch>[1];

export const useAdminApiFetch = () => {
  const { locale } = useI18n();
  const requestHeaders = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

  return <T>(request: Parameters<typeof $fetch<T>>[0], options: AdminApiFetchOptions = {}) => {
    const headers = new Headers(requestHeaders);
    new Headers(options.headers).forEach((value, key) => headers.set(key, value));
    headers.set("x-viewer-locale", locale.value);
    return $fetch<T>(request, { ...options, headers });
  };
};
