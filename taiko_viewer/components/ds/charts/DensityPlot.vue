<script setup lang="ts">
import type { ChartTimeline } from "~/types/chartTimeline";
import type { ChartRow } from "~/utils/chartRows";
import DensityPreview from "./DensityPreview.vue";
import { chartDensity, chartClock } from "~/utils/chartDensity";

const props = defineProps<{
  chart: ChartTimeline;
  catalogCombo: number;
  sheet: HTMLImageElement | null | undefined;
  rows: ChartRow[];
  previewState: string;
}>();
const emit = defineEmits<{ inspect: [] }>();
const { t } = useI18n();
const { duration, gogo } = props.chart;
const { bins, total, average, peak } = chartDensity(props.chart);
const scale = Math.max(4, Math.ceil(peak / 4) * 4);
const path = "M0 0" + bins.map((value, i) => `V${value}H${Math.min(i + 1, duration)}`).join("");
const percent = (time: number) => (time / duration) * 100 + "%";
const plot = ref<HTMLElement>();
const width = ref(0);
const time = ref(0);
const active = ref(false);
const below = ref(false);
const current = computed(() => bins[Math.min(bins.length - 1, Math.floor(time.value))]);
const inGogo = computed(() => gogo.some(([a, b]) => time.value >= a && time.value < b));
const readout = computed(() => `${chartClock(time.value === duration ? Math.round(duration) : time.value)} · ${current.value} ${t("rework.songDetail.density.unit")}${inGogo.value ? " · GOGOTIME" : ""}`);
const ticks = computed(() => {
  const gap = width.value < 450 ? 4 : 7;
  const stride = [1, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300, 600].find(n => n >= duration / gap) ?? 900;
  const values = [0];
  for (let tick = stride; tick < duration - stride * 0.7; tick += stride) values.push(tick);
  return [...values, duration];
});
let observer: ResizeObserver;
onMounted(() => {
  observer = new ResizeObserver(([entry]) => { if (entry) width.value = entry.contentRect.width; });
  observer.observe(plot.value!);
});
onBeforeUnmount(() => observer.disconnect());
onDeactivated(() => { active.value = false; });

function show(at: number, bounds = plot.value!.getBoundingClientRect()) {
  below.value = bounds.top < 238 && bounds.bottom + 192 < window.innerHeight;
  time.value = Math.min(duration, Math.max(0, at));
  if (!active.value) emit("inspect");
  active.value = true;
}
function point(event: PointerEvent) {
  if (!event.isPrimary) return;
  const el = plot.value!;
  if (event.type === "pointerdown") {
    el.setPointerCapture(event.pointerId);
    el.focus({ preventScroll: true });
  }
  const box = el.getBoundingClientRect();
  show((event.clientX - box.left) * duration / box.width, box);
}
function move(event: KeyboardEvent) {
  const steps: Record<string, number> = {
    ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1, PageDown: -10, PageUp: 10,
    Home: -duration, End: duration
  };
  if (event.key === "Escape") active.value = false;
  if (!Object.hasOwn(steps, event.key)) return;
  event.preventDefault();
  show(time.value + steps[event.key]!);
}
</script>

<template>
  <dl class="metrics">
    <div>
      <dt>{{ t("rework.songDetail.density.duration") }}</dt>
      <dd>{{ chartClock(Math.round(duration)) }}</dd>
    </div>
    <div>
      <dt>{{ t("rework.songDetail.density.average") }}</dt>
      <dd>{{ average.toFixed(2) }} <small>{{ t("rework.songDetail.density.unit") }}</small></dd>
    </div>
    <div>
      <dt>{{ t("rework.songDetail.density.peak") }}</dt>
      <dd>{{ peak }} <small>{{ t("rework.songDetail.density.unit") }}</small></dd>
    </div>
  </dl>
  <div class="legend">
    <span class="line-key">{{ t("rework.songDetail.density.name") }}</span>
    <span v-if="gogo.length" class="gogo-key">GOGOTIME</span>
    <span v-if="total !== catalogCombo">{{ t("rework.songDetail.density.source", { total }) }}</span>
    <span v-if="chart.branched" class="branch">{{ t("rework.songDetail.density.branch") }}</span>
  </div>
  <div
    ref="plot" class="plot" tabindex="0" role="slider"
    :aria-label="t('rework.songDetail.density.label')" :aria-valuetext="readout"
    :aria-valuemin="0" :aria-valuemax="duration" :aria-valuenow="time"
    @pointerdown="point" @pointermove="point" @pointerenter="point"
    @pointerleave="$event.pointerType !== 'touch' && (active = false)"
    @pointercancel="active = false" @blur="active = false" @keydown="move"
    @focus="show(time)"
  >
    <svg v-memo="[ticks]" :viewBox="`0 0 ${duration} ${scale}`" preserveAspectRatio="none" aria-hidden="true">
      <g :transform="`translate(0 ${scale}) scale(1 -1)`">
        <path v-for="n in 3" :key="n" :d="`M0 ${n * scale / 4}H${duration}`" class="grid-line" />
        <path v-for="tick in ticks" :key="'x'+tick" :d="`M${tick} 0V${scale}`" class="grid-line" />
        <g v-for="[start, end] in gogo" :key="start">
          <rect :x="start" y="0" :width="end - start" :height="scale" class="gogo-band" />
          <path :d="`M${start} ${scale}H${end}`" class="gogo-top" />
        </g>
        <path :d="path + 'V0Z'" class="area" />
        <path :d="path" class="curve" />
      </g>
    </svg>
    <span v-for="n in [0, scale / 2, scale]" :key="n" class="y-axis" :style="{ bottom: n / scale * 100 + '%' }">{{ n }}</span>
    <span v-for="tick in ticks" :key="tick" class="tick" :class="{ start: tick === 0, end: tick === duration }" :style="{ left: percent(tick) }">
      {{ chartClock(Math.round(tick)) }}
    </span>
    <template v-if="active">
      <div class="cursor" :style="{ left: percent(time) }">
        <i :style="{ bottom: (current || 0) / scale * 100 + '%' }" />
      </div>
      <DensityPreview
        :sheet="sheet" :state="previewState" :rows="rows" :beat-map="chart.beatMap" :duration="duration" :time="time" :width="Math.min(720, width + 24)" :readout="readout" :below="below"
      />
    </template>
  </div>
</template>

<style scoped>
.metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin: 0;
  padding: var(--sp-3) 0;
  border-block: 1px solid var(--line);
}
.metrics > div + div {
  padding-left: clamp(8px, 2vw, 24px);
  border-left: 1px solid var(--line);
}
.metrics dt, .legend, .metrics small {
  color: var(--ink-2);
  font: 600 var(--fs-12)/1.5 var(--font-ui);
}
.metrics dd {
  margin: 2px 0 0;
  font: 750 var(--fs-22)/1.2 var(--font-display);
  font-variant-numeric: tabular-nums;
}
.metrics small { white-space: nowrap; }
.legend, .legend span {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
.legend { margin: var(--sp-4) 0; gap: var(--sp-4); }
.legend .branch { margin-left: auto; }
.line-key::before, .gogo-key::before {
  content: "";
  width: 17px;
  border-radius: 2px;
  border-top: 3px solid var(--ka-ink);
}
.gogo-key::before {
  height: 10px;
  background: color-mix(in srgb, var(--roll) 32%, transparent);
  border-color: var(--roll);
}
.plot {
  position: relative;
  height: 132px;
  margin: 0 0 36px 24px;
  background: var(--bg-sunk);
  border-radius: var(--r-xs);
  font: 600 var(--fs-12)/1 var(--font-ui);
  font-variant-numeric: tabular-nums;
  color: var(--ink-2);
  cursor: crosshair;
  touch-action: pan-y pinch-zoom;
  user-select: none;
}
.plot:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 3px; }
.plot > * { pointer-events: none; }
.plot svg { display: block; width: 100%; height: 100%; border-radius: inherit; }
.plot path { vector-effect: non-scaling-stroke; }
.grid-line { stroke: var(--line); }
.area { fill: var(--ka); fill-opacity: .19; }
.curve { fill: none; stroke: var(--ka-ink); stroke-width: 1.7; stroke-linejoin: round; }
.gogo-band { fill: var(--roll); fill-opacity: .26; }
.gogo-top { stroke: var(--roll); stroke-width: 6; }
.y-axis { position: absolute; right: calc(100% + 7px); transform: translateY(50%); }
.tick { position: absolute; top: calc(100% + 7px); transform: translateX(-50%); }
.tick.start { transform: none; }
.tick.end { transform: translateX(-100%); }
.cursor {
  position: absolute;
  inset-block: 0;
  width: 1px;
  background: var(--ink);
}
.cursor i {
  position: absolute;
  width: 10px;
  height: 10px;
  transform: translate(-50%, 50%);
  border: 2px solid var(--surface);
  border-radius: 50%;
  background: var(--ka-ink);
}
@media (max-width: 520px) {
  .metrics dd { font-size: var(--fs-18); }
  .metrics small { font-size: var(--fs-11); }
  .legend { gap: var(--sp-2); }
}
@media (max-width: 364px) {
  .metrics small { display: block; }
}
</style>
