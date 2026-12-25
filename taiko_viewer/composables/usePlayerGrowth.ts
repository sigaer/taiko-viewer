import type { PlayerGrowthOverview } from '~/types/player-growth';
const emptyGrowth = (): PlayerGrowthOverview => ({
  activeGoal: null,
  playerState: { overallRating: null, skills: [], priorityDimension: null, tiedDimensions: [], dataSufficiency: 'insufficient', basis: 'insufficient-evidence', sampleCount: 0 },
  todayPlan: { targetDimension: null, items: [], usedFallback: false },
  dailyProgress: { calendarDay: '', dataMode: 'INSUFFICIENT', attendance: 'unknown', uniqueCharts: null, events: [] },
  dataStatus: { mode: 'INSUFFICIENT', timezone: 'Asia/Shanghai' }
});
export const usePlayerGrowth = (enabled: MaybeRefOrGetter<boolean>, userId: MaybeRefOrGetter<number | null>) => {
  const apiFetch = useViewerApiFetch();
  const homeGeneration = useState("account-home-generation", () => 0);
  const { currentBinding, initialOverview } = useHomeState();
  const growth = ref<PlayerGrowthOverview>(emptyGrowth());
  const pending = ref(false);
  const error = shallowRef<unknown>(null);
  const refreshing = ref(false);
  const refreshError = shallowRef<unknown>(null);
  let loaded = false;
  let generation = 0;
  let disposed = false;
  let inactive = false;
  let needsLoad = false;
  const identity = computed(() => `${toValue(userId) || ''}:${currentBinding.value?.id || ''}:${toValue(enabled)}`);
  const load = async (expectedIdentity = identity.value): Promise<boolean> => {
    if (disposed || expectedIdentity !== identity.value) return false;
    if (inactive) { needsLoad = true; return false; }
    needsLoad = false;
    requestRefresh.cancelPending();
    if (import.meta.server) { pending.value = !loaded && Boolean(toValue(enabled) && toValue(userId)); return false; }
    const request = ++generation;
    const profile = String(currentBinding.value?.id || '');
    if (!toValue(enabled) || !toValue(userId) || !currentBinding.value?.id) { growth.value = emptyGrowth(); pending.value = false; refreshing.value = false; return false; }
    pending.value = !loaded; refreshing.value = loaded; error.value = null; refreshError.value = null;
    try {
      const result = await apiFetch<PlayerGrowthOverview>('/api/account/growth/overview', { retry: 0 });
      if (request !== generation || expectedIdentity !== identity.value) return false;
      if (result.profileId && profile && result.profileId !== profile) throw new Error('profile-changed');
      growth.value = result; loaded = true;
      return true;
    } catch (e) { if (request === generation) { if (loaded) refreshError.value = e; else error.value = e; } return false; }
    finally { if (request === generation) { pending.value = false; refreshing.value = false; } }
  };
  const requestRefresh = useAccountDataRefresh(homeGeneration, () => {
    generation++;
    needsLoad = true;
  }, () => load());
  watch(identity, (_: string, previous?: string) => {
    generation++;
    const seed = previous === undefined && toValue(enabled) && toValue(userId) ? initialOverview?.value : undefined;
    loaded = !!seed && seed.profileId === String(currentBinding.value?.id);
    growth.value = loaded ? seed! : emptyGrowth();
    error.value = null;
    refreshError.value = null;
    if (!loaded) void load();
  }, { immediate: true, flush: 'sync' });
  onDeactivated(() => { inactive = true; needsLoad ||= pending.value || refreshing.value; generation++; pending.value = false; refreshing.value = false; });
  onActivated(() => { if (!inactive) return; inactive = false; if (needsLoad) requestRefresh(); });
  onScopeDispose(() => { disposed = true; generation++; });
  return { growth, pending, error, refreshing, refreshError, identity, refresh: load };
};
