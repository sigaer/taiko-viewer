<script setup lang="ts">
import { computed } from "vue";
import { diffConstant } from "~/components/ds/Diff.vue";
import type { ChartUgcSummary } from "~/types/ugc";

const props = defineProps<{ summary: ChartUgcSummary; constant?: number | string | null }>();
const { t } = useI18n();
const value = computed(() => diffConstant(props.constant));
</script>

<template>
  <div class="feedback-link">
    <span v-if="value" class="num">{{ t("ds.diff.constant", { value }) }}</span>
    <a href="#chart-ugc" class="rw-link">
      {{ t("ugc.jump") }}
      <span v-if="summary.difficulty.count" class="num">{{ t("ugc.difficulty.votes", { count: summary.difficulty.count }) }}</span>
      <ReworkIcon name="chevron" />
    </a>
  </div>
</template>

<style scoped>
.feedback-link { display: none; }
@media (max-width: 1099px) {
  .feedback-link {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sp-2);
    padding-inline: var(--sp-1);
    color: var(--ink-2);
    font-size: var(--fs-14);
  }
  .feedback-link a {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    margin-inline-start: auto;
    min-height: var(--hit);
  }
  .feedback-link svg { width: 16px; height: 16px; }
}
@media (min-width: 768px) {
  .feedback-link > span { display: none; }
}
</style>
