/** Historical charts remain searchable without changing the user's play region. */
export function useChartRegion() {
  const { region } = useViewerRegion();
  const { locale } = useI18n();
  const showAll = ref(false);
  const chartQuery = computed(() => ({ region: showAll.value ? undefined : region.value, lang: locale.value }));
  return { showAll, chartQuery };
}
