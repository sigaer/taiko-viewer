import type { HomeContentPayload } from "~/types/content";

const createDefaultPayload = (): HomeContentPayload => ({
  latestSongs: []
});

export const useHomeContent = () => {
  const apiFetch = useViewerApiFetch();
  const { region } = useViewerRegion();
  return useLazyAsyncData<HomeContentPayload>(
    () => `home-content-${region.value}`,
    () => apiFetch<HomeContentPayload>("/api/content/home", { query: { region: region.value } }),
    {
      default: createDefaultPayload
    }
  );
};
