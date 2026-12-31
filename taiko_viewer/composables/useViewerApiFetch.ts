type ViewerApiFetchOptions = Parameters<typeof $fetch>[1];

const createLocaleHeaders = (baseHeaders: HeadersInit | undefined, locale: string, extra?: HeadersInit) => {
  const headers = new Headers(baseHeaders || {});
  new Headers(extra).forEach((value, key) => headers.set(key, value));
  headers.set("x-viewer-locale", locale);
  return headers;
};

export const useViewerApiFetch = () => {
  const { locale } = useI18n();
  const nuxt = useNuxtApp();
  const requestHeaders = import.meta.server ? useRequestHeaders(["cookie", "accept-language"]) : undefined;

  // Binding mutations invalidate the Home resolver without adding a Goal GET.
  // Capture Nuxt state during setup; do not call composables after the await.
  const homeResolvedUserId = useState<number | null>("home-state-resolved-user-id", () => null);
  const bindingGeneration = useState("account-binding-generation", () => 0);
  const scoreGeneration = useState("account-score-generation", () => 0);
  const homeGeneration = useState("account-home-generation", () => 0);
  return async <T>(request: Parameters<typeof $fetch<T>>[0], options: ViewerApiFetchOptions = {}) => {
    const result = await $fetch<T>(request, {
      ...options,
      headers: createLocaleHeaders(requestHeaders, locale.value, options.headers)
    });
    if (typeof request === "string" && options.method && String(options.method).toUpperCase() !== "GET") {
      if (import.meta.client && ["/api/account/auth/login", "/api/account/auth/logout", "/api/account/auth/reset-password"].includes(request)) {
        nuxt.$notifyAccountChange?.("session");
      }
      const manual = request === "/api/account/manual";
      const action = manual ? (options.body as { action?: string })?.action : undefined;
      const binding = /^\/api\/account\/(bindings|qq)(?:\/|$)/.test(request)
        || (manual && ["create", "claim", "detach", "delete-account", "rename"].includes(action || ""));
      const sync = /^\/api\/account\/sync(?:\/|$)/.test(request);
      const score = sync || request.startsWith("/api/account/songs/")
        || action === "score-upsert" || action === "score-delete";
      if (binding || score || request === "/api/account/growth/goal/evaluate-current") {
        homeResolvedUserId.value = null;
        if (binding) bindingGeneration.value++;
        if (sync || request.endsWith("/evaluate-current")) homeGeneration.value++;
        if (score || (binding && manual)) scoreGeneration.value++;
        if (import.meta.client && (binding || score)) nuxt.$notifyAccountChange?.(binding ? "bindings" : "scores");
      }
    }
    return result;
  };
};
