<script setup lang="ts">
import type { ChartTimeline } from "~/types/chartTimeline";
import { chartClock } from "~/utils/chartDensity";

const props = defineProps<{ chart: ChartTimeline; time: number; width: number; readout: string; below: boolean }>();
const speed = 200; // pixels per second, with a shorter window on narrow screens
const x = (at: number) => (at - props.time) * speed + props.width / 2;
const radius = (type: number) => [3, 4, 6, 9].includes(type) ? 12 : 8;
const notes = computed(() => props.chart.notes.filter(([start, , end]) => x(end ?? start) >= -14 && x(start) <= props.width + 14));
const bars = computed(() => props.chart.measures.filter(at => x(at) >= 0 && x(at) <= props.width));
const ticks = computed(() => {
  const result = [];
  for (let n = Math.max(0, Math.ceil(props.time - props.width / 2 / speed)); n <= props.chart.duration && x(n) < props.width; n++) {
    if (x(n) > 16 && x(n) < props.width - 16) result.push(n);
  }
  return result;
});
const left = computed(() => `clamp(-24px, ${100 * props.time / props.chart.duration}% - ${props.width / 2}px, 100% - ${props.width}px)`);
</script>

<template>
  <div class="preview" :class="{ below }" :style="{ width: width + 'px', left }" aria-hidden="true">
    <div class="readout">{{ readout }}</div>
    <svg :width="width" height="68">
      <rect v-for="[start, end] in chart.gogo" :key="start" :x="x(start)" :width="(end - start) * speed" height="46" class="gogo" />
      <path v-for="at in bars" :key="at" :d="`M${x(at)} 0v46`" class="bar" />
      <path :d="`M0 46h${width}`" class="baseline" />
      <g v-for="tick in ticks" :key="tick">
        <path :d="`M${x(tick)} 46v4`" class="bar" />
        <text :x="x(tick)" y="62" text-anchor="middle">{{ chartClock(tick) }}</text>
      </g>
      <g v-for="([start, type, end], i) in notes" :key="i" :transform="`translate(${x(start)},23)`">
        <rect v-if="end" :x="-radius(type)" :y="-radius(type)" :rx="radius(type)"
          :width="Math.max(0, end - start) * speed + 2 * radius(type)" :height="2 * radius(type)" class="roll" />
        <circle :r="radius(type)" class="head" :class="{ ka: type === 2 || type === 4, roll: type >= 5, balloon: type >= 7 }" />
        <path v-if="type < 5" d="M-3 -1h.1M3 -1h.1M-2 2q2 2 4 0" class="face" />
      </g>
      <path :d="`M${width / 2} 0v46`" class="needle" />
      <path :d="`M${width / 2 - 5} 0h10l-5 6Z`" class="tip" />
    </svg>
  </div>
</template>

<style scoped>
.preview {
  position: absolute;
  z-index: 2;
  bottom: calc(100% + 8px);
  background: var(--lane);
  border-radius: var(--r-ctl);
  color: var(--lane-ink);
  box-shadow: var(--shadow-pop);
  overflow: hidden;
  pointer-events: none;
}
.preview.below { bottom: auto; top: calc(100% + 26px); }
.readout {
  padding: var(--sp-2);
  text-align: center;
  font-size: var(--fs-13);
  border-bottom: 1px solid var(--lane-line);
}
svg { display: block; }
.gogo { fill: var(--lane-roll); opacity: .19; }
.bar { stroke: var(--lane-measure); }
.baseline { stroke: var(--lane-line); }
text { fill: var(--lane-ink-2); font-size: var(--fs-11); }
.head, .roll { stroke: var(--note-ring); stroke-width: 1.5; fill: var(--lane-don); }
.ka { fill: var(--lane-ka); }
.roll { fill: var(--lane-roll); }
.balloon { fill: var(--lane-don); stroke: var(--lane-roll); stroke-width: 3; }
.face { stroke: var(--lane); stroke-width: 1.6; stroke-linecap: round; fill: none; }
.needle { stroke: var(--lane-ink); stroke-width: 1.5; }
.tip { fill: var(--lane-ink); }
</style>
