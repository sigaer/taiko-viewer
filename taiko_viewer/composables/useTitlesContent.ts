import type { TitlesPagePayload } from "~/types/content";

const createDefaultPayload = (): TitlesPagePayload => ({
  titles: [],
  total: 0
});

export const useTitlesContent = (catalog: Ref<"cn" | "hiroba">) => {
  const { locale } = useI18n();
  const apiFetch = useViewerApiFetch();
  return useAsyncData(() => `content-titles-page-${catalog.value}-${locale.value}`,
    () => apiFetch<TitlesPagePayload>("/api/content/titles", { query: { catalog: catalog.value } }), {
    default: createDefaultPayload
  });
};
