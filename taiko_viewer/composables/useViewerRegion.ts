import { isArcadeRegion, type ArcadeRegion } from '~/utils/arcadeRegion';

// A browsing preference only. Account reads, writes and ownership use the server binding.
export function useViewerRegion() {
  const { locale } = useI18n();
  const stored = useCookie<string | null>('viewer_region', { sameSite: 'lax', maxAge: 365 * 86400, path: '/' });
  const choice = useState<ArcadeRegion | null>('viewer-region', () => isArcadeRegion(stored.value) ? stored.value : null);
  const region = computed<ArcadeRegion>(() => choice.value ?? (locale.value === 'ja' ? 'jp' : 'cn'));
  const select = (next: ArcadeRegion) => {
    if (!isArcadeRegion(next)) return;
    choice.value = next;
    stored.value = next;
  };
  return { region, select, preferHiroba: () => { if (!choice.value) select('jp'); } };
}

/** Search honours an explicitly shared catalogue link without saving it as a preference. */
export function useSearchRegion() {
  const { region } = useViewerRegion();
  const route = useRoute();
  return computed(() => isArcadeRegion(route.query.region) ? route.query.region : region.value);
}
