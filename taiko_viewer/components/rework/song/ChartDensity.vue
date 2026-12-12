<script setup lang="ts">
import type { ChartTimeline } from "~/types/chartTimeline";
import DensityPlot from "~/components/ds/charts/DensityPlot.vue";

const props = defineProps<{ songId: number; difficulty: number; side: string; comboLabel: string }>();
const { t } = useI18n();
const api = useViewerApiFetch();
const request = new AbortController();
const chart = shallowRef<ChartTimeline | null>(null);
const pending = ref(true);
const failed = ref(false);

async function load() {
  pending.value = true;
  failed.value = false;
  try {
    const result = await api<{ timeline: ChartTimeline | null }>(`/api/content/songs/${props.songId}/timeline`, {
      query: { difficulty: props.difficulty, side: props.side }, signal: request.signal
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
    <DensityPlot v-else-if="chart" :chart="chart" :catalog-combo="Number(comboLabel)" />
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
