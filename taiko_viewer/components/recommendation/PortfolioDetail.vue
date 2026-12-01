<script setup lang="ts">
import { computed } from 'vue';
import type { PortfolioDetail } from '~/types/recommendation-portfolio';
import { portfolioEvidenceRows } from '~/utils/portfolioEvidence';
import { formatScoreRank } from '~/utils/scoreRank';
import { dimensionLabelKey } from '~/utils/rework/today';

const props = defineProps<{ detail: PortfolioDetail }>();
const { t, locale } = useI18n();
const rows = computed(() => portfolioEvidenceRows(props.detail));
const numeric = (value: number | null) => value === null ? '—' : value.toLocaleString(locale.value === 'ja' ? 'ja-JP' : 'zh-CN');
const dimension = (value: string) => ['big_song', 'stamina', 'speed', 'accuracy_power', 'rhythm', 'complex'].includes(value) ? t(dimensionLabelKey(value)) : value;
const evidenceValue = (key: string, value: string | number | boolean) => {
  if (key === 'observedRank' || key === 'targetRank') return formatScoreRank(Number(value), locale.value);
  if (key === 'dimension') return dimension(String(value));
  if (['ready_now', 'reasonable_stretch', 'Growth', 'Stretch', 'Comfort', 'Overreach', 'full_combo', 'dondaful_combo', 'high', 'medium', 'low'].includes(String(value))) return t(`portfolio.values.${value}`);
  return typeof value === 'number' ? numeric(value) : String(value);
};
</script>

<template>
  <div class="portfolio-detail">
    <dl class="portfolio-detail__facts">
      <template v-if="detail.card.module === 'pb' || detail.card.module === 'flag'">
        <div><dt>{{ t('portfolio.currentScore') }}</dt><dd class="num">{{ numeric(detail.card.currentScore) }}</dd></div>
        <div><dt>{{ t(detail.card.module === 'pb' ? 'portfolio.stableTarget' : 'portfolio.scoreline') }}</dt><dd class="num">{{ numeric(detail.card.target) }}</dd></div>
        <div v-if="detail.card.challenge !== null"><dt>{{ t('portfolio.challenge') }}</dt><dd class="num">{{ numeric(detail.card.challenge) }}</dd></div>
        <div><dt>{{ t('portfolio.scoreGap') }}</dt><dd class="num">{{ numeric(detail.card.scoreGap) }}</dd></div>
      </template>
      <template v-else>
        <div><dt>{{ t('portfolio.currentStatus') }}</dt><dd>{{ detail.card.status }}</dd></div>
        <div><dt>{{ t('portfolio.targetStatus') }}</dt><dd>{{ detail.card.goal }}</dd></div>
        <div v-if="detail.card.trainingStage"><dt>{{ t('portfolio.trainingStage') }}</dt><dd>{{ detail.card.trainingStage }}</dd></div>
      </template>
      <div v-for="row in rows" :key="row.key"><dt>{{ t(`portfolio.evidence.${row.key}`) }}</dt><dd>{{ evidenceValue(row.key, row.value) }}</dd></div>
      <div v-if="detail.weakDimensions.length"><dt>{{ t('portfolio.weakDimensions') }}</dt><dd>{{ detail.weakDimensions.map(dimension).join(' · ') }}</dd></div>
    </dl>
    <p v-if="detail.card.module === 'pb'" class="portfolio-detail__missing">{{ t('portfolio.missingPersonalReference') }}</p>
    <p v-if="detail.card.module === 'specialist'" class="portfolio-detail__missing">{{ t('portfolio.missingStructure') }}</p>
    <details class="portfolio-detail__reason">
      <summary>{{ t('portfolio.reason') }}</summary>
      <p>{{ detail.reason }}</p>
      <p v-if="detail.summary">{{ detail.summary }}</p>
      <p v-if="detail.confidence">{{ t('portfolio.confidence') }}：{{ evidenceValue('confidence', detail.confidence) }}</p>
    </details>
  </div>
</template>

<style scoped>
.portfolio-detail { color: var(--ink-2); font-size: var(--fs-14); }
.portfolio-detail__facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: var(--sp-3); margin: 0; }
.portfolio-detail__facts div { min-width: 0; }
.portfolio-detail dt { color: var(--ink-3); font-size: var(--fs-13); }
.portfolio-detail dd { margin: 3px 0 0; color: var(--ink); overflow-wrap: anywhere; }
.portfolio-detail__missing { color: var(--ink-3); font-size: var(--fs-13); margin: var(--sp-3) 0; }
.portfolio-detail__reason { margin-top: var(--sp-3); border-top: 1px solid var(--line); }
.portfolio-detail__reason summary { min-height: var(--hit); display: flex; align-items: center; color: var(--link); cursor: pointer; }
.portfolio-detail__reason summary:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 3px; }
.portfolio-detail__reason p { margin: 0 0 var(--sp-2); line-height: var(--lh-body); }
</style>
