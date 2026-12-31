import { computed, ref, watch, onMounted, onActivated, onDeactivated, onScopeDispose } from 'vue';
import type { PortfolioSnapshot, PortfolioCard, PortfolioDetail, PortfolioReadState } from '~/types/recommendation-portfolio';

type Runtime = { identity: string; generation: number; controller: AbortController | null; pending: Promise<boolean> | null; consumers: Set<object> };
const runtimes = new WeakMap<object, Runtime>();
const failureState = (error: unknown): PortfolioReadState => {
  const failure = error as { statusCode?: number; status?: number; data?: { data?: { state?: PortfolioReadState }; state?: PortfolioReadState } };
  const state = failure?.data?.data?.state || failure?.data?.state;
  if (state && ['waiting', 'missing', 'changed', 'unavailable', 'unbound'].includes(state)) return state;
  const status = Number(failure?.statusCode || failure?.status);
  return status === 409 ? 'changed' : status === 404 ? 'missing' : 'unavailable';
};

export function useRecommendationPortfolio() {
  const { region } = useViewerRegion();
  const { locale } = useI18n();
  const api = useViewerApiFetch();
  const account = useState<{ id: number } | null>('account-user', () => null);
  const bindingGeneration = useState('account-binding-generation', () => 0);
  const homeGeneration = useState('account-home-generation', () => 0);
  const { currentBinding } = useHomeState();
  const identity = computed(() => JSON.stringify([account.value?.id, bindingGeneration.value, homeGeneration.value,
    region.value, locale.value, currentBinding.value?.id, currentBinding.value?.taikoId, currentBinding.value?.source]));
  const snapshot = useState<PortfolioSnapshot | null>('recommendation-portfolio', () => null);
  const state = useState<PortfolioReadState>('recommendation-portfolio-state', () => 'idle');
  const app = useNuxtApp();
  if (!runtimes.has(app)) runtimes.set(app, { identity: identity.value, generation: 0, controller: null, pending: null, consumers: new Set() });
  const runtime = runtimes.get(app)!;
  let active = false, disposed = false;
  const consumer = {};
  const expandedAction = ref<string | null>(null);
  const detail = ref<PortfolioDetail | null>(null);
  const detailState = ref<PortfolioReadState>('idle');
  let detailGeneration = 0, detailController: AbortController | null = null;
  const clearDetail = () => { detailGeneration++; detailController?.abort(); detailController = null; expandedAction.value = null; detail.value = null; detailState.value = 'idle'; };
  const invalidate = () => {
    clearDetail();
    if (runtime.identity === identity.value) return;
    runtime.identity = identity.value; runtime.generation++; runtime.controller?.abort(); runtime.controller = null;
    runtime.pending = null; snapshot.value = null; state.value = 'idle';
  };
  const load = async (force = false): Promise<boolean> => {
    invalidate();
    if (disposed || !active || !account.value) return false;
    if (runtime.pending && !force) return runtime.pending;
    runtime.controller?.abort();
    const request = ++runtime.generation, expected = identity.value;
    const controller = new AbortController(); runtime.controller = controller;
    snapshot.value = null; state.value = 'loading';
    const current = () => runtime.consumers.size > 0 && !controller.signal.aborted && request === runtime.generation && expected === runtime.identity;
    const pending = (async () => {
      try {
        const result = await api<PortfolioSnapshot>('/api/account/recommendation/portfolio', { signal: controller.signal, retry: 0, cache: 'no-store' });
        if (!current()) return false;
        if (currentBinding.value?.id && result.profileId !== String(currentBinding.value.id)) throw { statusCode: 409 };
        snapshot.value = result; state.value = 'ready';
        return true;
      } catch (error) {
        if (current()) { snapshot.value = null; state.value = failureState(error); }
        return false;
      } finally {
        if (request === runtime.generation) { runtime.pending = null; runtime.controller = null; }
      }
    })();
    runtime.pending = pending;
    return pending;
  };
  const toggle = async (card: PortfolioCard) => {
    if (expandedAction.value === card.actionId) { clearDetail(); return; }
    clearDetail();
    const batch = snapshot.value;
    if (!active || disposed || !batch || !Object.values(batch.modules).some(cards => cards.some(item => item.actionId === card.actionId))) return;
    const request = detailGeneration, generation = runtime.generation, expected = identity.value;
    expandedAction.value = card.actionId; detailState.value = 'loading';
    detailController = new AbortController();
    const current = () => !disposed && active && request === detailGeneration && generation === runtime.generation && expected === identity.value && snapshot.value === batch;
    try {
      const result = await api<PortfolioDetail>(`/api/account/recommendation/portfolio/${batch.batchId}/actions/${card.actionId}`, { signal: detailController.signal, retry: 0, cache: 'no-store' });
      if (!current()) return;
      if (result.schemaVersion !== 2 || result.fingerprint !== batch.fingerprint ||
          result.evidenceRevision?.format !== 1 || result.evidenceRevision.catalogRevision !== batch.catalogRevision ||
          result.evidenceRevision.cohortRevision !== batch.cohortRevision || result.profileId !== batch.profileId || result.sourcePublicationId !== batch.sourcePublicationId ||
          result.batchId !== batch.batchId || JSON.stringify(result.card) !== JSON.stringify(card)) throw { statusCode: 409 };
      detail.value = result; detailState.value = 'ready';
    } catch (error) {
      if (!current()) return;
      const next = failureState(error);
      if (['waiting', 'changed', 'missing', 'unbound'].includes(next)) { clearDetail(); snapshot.value = null; state.value = next; }
      else { detail.value = null; detailState.value = next; }
    } finally { if (request === detailGeneration) detailController = null; }
  };
  watch(snapshot, clearDetail, { flush: 'sync' });
  watch(identity, () => { invalidate(); if (active) void load(); }, { flush: 'sync' });
  const suspend = () => {
    active = false; clearDetail();
    runtime.consumers.delete(consumer);
    if (!runtime.consumers.size && runtime.pending) {
      runtime.generation++; runtime.controller?.abort(); runtime.controller = null; runtime.pending = null;
      snapshot.value = null; state.value = 'idle';
    }
  };
  onMounted(() => { active = true; runtime.consumers.add(consumer); void load(); });
  onActivated(() => { if (!active) { active = true; runtime.consumers.add(consumer); void load(); } });
  onDeactivated(suspend);
  onScopeDispose(() => { disposed = true; suspend(); });
  return { snapshot, state, expandedAction, detail, detailState, load, toggle };
}
