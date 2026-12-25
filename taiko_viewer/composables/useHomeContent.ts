import type { HomeContentPayload } from "~/types/content";

const createDefaultPayload = (): HomeContentPayload => ({
  latestSongs: []
});

export const useHomeContent = () => {
  const apiFetch = useViewerApiFetch();
  return useLazyAsyncData<HomeContentPayload>(
    "home-content",
    () => apiFetch<HomeContentPayload>("/api/content/home"),
    {
      default: createDefaultPayload
    }
  );
};
