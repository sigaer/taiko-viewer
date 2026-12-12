<script setup lang="ts">
import type { ChartTimeline } from "~/types/chartTimeline";
import { readChartRows } from "~/utils/chartRows";
import DensityPlot from "~/components/ds/charts/DensityPlot.vue";

const props = defineProps<{ songId: number; difficulty: number; side: string; comboLabel: string; sheet: HTMLImageElement | null | undefined }>();
const { t } = useI18n();
const api = useViewerApiFetch();
const request = new AbortController();
const chart = shallowRef<ChartTimeline | null>(null);
const pending = ref(true);
const failed = ref(false);

const inspecting = ref(false);
const generated = shallowRef<HTMLImageElement | null>(null);
const image = computed(() => generated.value ?? props.sheet);
const rows = computed(() => image.value && chart.value ? readChartRows(image.value, chart.value.beatMap) : []);
const rendering = ref(false);
const renderFailed = ref(false);

watch([inspecting, () => props.sheet], async ([active, sheet]) => {
  if (!active || sheet === undefined || rows.value.length || rendering.value || generated.value) return;
  rendering.value = true;
  try {
    const { renderPreviewSheet } = await import("~/utils/renderPreviewSheet");
    request.signal.throwIfAborted();
    generated.value = await renderPreviewSheet(props.songId, props.difficulty, props.side, request.signal);
    renderFailed.value = !rows.value.length;
  } catch {
    renderFailed.value = true;
  } finally {
    rendering.value = false;
  }
});

async function load() {
  pending.value = true;
  failed.value = false;
  try {
    const result = await api<{ timeline: ChartTimeline | null }>(`/api/content/songs/${props.songId}/timeline`, {
      query: { difficulty: props.difficulty, side: props.side, layout: "beats" }, signal: request.signal
    });
    chart.value = result.timeline;
  } catch {
    failed.value = !request.signal.aborted;
  } finally {
    pending.value = false;
  }
}
onMounted(load);
onBeforeUnmount(() => request.abort());
</script>

<template>
  <div class="density" :aria-busy="pending">
    <div v-if="pending" class="placeholder" role="status"><span class="rw-vh">{{ t("rework.songDetail.chart.loading") }}</span></div>
    <ReworkState v-else-if="failed" kind="failed" compact :title="t('rework.songDetail.density.failed')" @retry="load" />
    <DensityPlot
      v-else-if="chart" :chart="chart" :sheet="image" :rows="rows" :catalog-combo="Number(comboLabel)"
      :preview-state="renderFailed ? t('rework.songDetail.chart.failed') : !rows.length ? t('rework.songDetail.chart.loading') : ''"
      @inspect="inspecting = true"
    />
    <span v-else class="missing">{{ t("rework.songDetail.density.missing") }}</span>
  </div>
</template>

<style scoped>
.density { margin-bottom: var(--sp-3); }
.placeholder {
  height: 240px;
  background: var(--bg-sunk);
  border-radius: var(--r-ctl);
}
.missing { font-size: var(--fs-13); color: var(--ink-2); }
</style>
