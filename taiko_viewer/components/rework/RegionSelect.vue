<script setup lang="ts">
import { arcadeRegions, isArcadeRegion, type ArcadeRegion } from '~/utils/arcadeRegion';

const props = defineProps<{ current?: ArcadeRegion; allowAll?: boolean }>();
const showAll = defineModel<boolean>("showAll", { default: false });
const { t } = useI18n();
const { region, select } = useViewerRegion();
const emit = defineEmits<{ change: [region: ArcadeRegion] }>();
function change(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  if (props.allowAll && value === "all") {
    showAll.value = true;
    return;
  }
  showAll.value = false;
  if (!isArcadeRegion(value) || (props.current ?? region.value) === value) return;
  select(value);
  emit('change', value);
}
</script>

<template>
  <label class="region-choice">
    <span>{{ t('arcade.region') }}</span>
    <select :value="showAll ? 'all' : current ?? region" class="rw-input" @change="change">
      <option v-if="allowAll" value="all">{{ t('arcade.allCharts') }}</option>
      <option v-for="item in arcadeRegions" :key="item" :value="item">{{ t(`arcade.names.${item}`) }}</option>
    </select>
  </label>
</template>

<style scoped>
.region-choice { display:flex; align-items:center; gap:var(--sp-2); min-width:0; max-width:100%; font-size:var(--fs-14); color:var(--ink-2); }
.region-choice span { flex:none; }
.region-choice select { width:auto; min-height:var(--hit); min-width:0; max-width:100%; font:inherit; color:var(--ink); cursor:pointer; }
.region-choice select:focus-visible { outline:2px solid var(--selected-line); outline-offset:2px; }
</style>
