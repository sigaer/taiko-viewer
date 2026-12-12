<script setup lang="ts">
import type { ChartTimeline } from "~/types/chartTimeline";
import { chartBeat, chartCrop, type ChartRow } from "~/utils/chartRows";

const props = defineProps<{
  sheet: HTMLImageElement | null | undefined;
  state: string;
  rows: ChartRow[];
  beatMap: ChartTimeline["beatMap"];
  duration: number;
  time: number;
  width: number;
  readout: string;
  below: boolean;
}>();
const left = computed(() => `clamp(-24px, ${100 * props.time / props.duration}% - ${props.width / 2}px, 100% - ${props.width}px)`);
const canvas = ref<HTMLCanvasElement>();
const crop = computed(() => props.rows.length ? chartCrop(props.rows, chartBeat(props.beatMap, props.time), props.width) : null);

// On short rows the cursor moves over a stationary image. Blit again only
// when the source rectangle moves or the canvas has been remounted.
let drawn: ReturnType<typeof chartCrop> = null;
let source: HTMLImageElement | null = null;
watchPostEffect(() => {
  const region = crop.value;
  if (!region || !canvas.value || !props.sheet) {
    drawn = null;
    return;
  }
  const { left, top, width, height } = region;
  if (props.sheet === source && drawn?.top === top && drawn.left === left && drawn.width === width) return;
  drawn = region;
  source = props.sheet;
  canvas.value.getContext("2d")?.drawImage(props.sheet, left, top, width, height, 0, 0, width, height);
});
</script>

<template>
  <div class="preview" :class="{ below }" :style="{ width: width + 'px', left }" aria-hidden="true">
    <div class="readout">{{ readout }}</div>
    <div v-if="state" class="readout">{{ state }}</div>
    <div v-else-if="crop" class="slice" :style="{ width: crop.width * 1.25 + 'px' }">
      <canvas ref="canvas" :width="crop.width" :height="crop.height" />
      <i :style="{ left: crop.cursor / crop.width * 100 + '%' }" />
    </div>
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
  padding: var(--sp-3);
  text-align: center;
  font-size: var(--fs-13);
}
.slice { position: relative; margin-inline: auto; max-width: 100%; }
canvas { display: block; width: 100%; height: auto; }
.slice i {
  position: absolute;
  inset-block: 0;
  width: 2px;
  transform: translateX(-50%);
  background: var(--lane);
  box-shadow: 0 0 0 1px var(--lane-ink);
}
.slice i::before {
  content: "";
  position: absolute;
  top: 0;
  left: -5px;
  border: 6px solid transparent;
  border-top: 8px solid var(--lane);
}
</style>
