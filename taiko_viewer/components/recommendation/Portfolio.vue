<script setup lang="ts">
import { useRecommendationPortfolio } from '~/composables/useRecommendationPortfolio';

defineProps<{ detailed?: boolean }>();
const emit = defineEmits<{ generate: [] }>();
const { t } = useI18n();
const localePath = useLocalePath();
const { snapshot, state, expandedAction, detail, detailState, load, toggle } = useRecommendationPortfolio();
</script>

<template>
  <ReworkPanel class="recommendation-portfolio" :title="t('portfolio.title')" :data-batch-id="snapshot?.batchId" :data-portfolio-state="state">
    <template #actions>
      <button v-if="detailed" type="button" class="rw-btn rw-btn--sm" :disabled="state === 'loading'" @click="load(true)">{{ t('portfolio.readCurrent') }}</button>
      <NuxtLink v-else class="rw-link portfolio-more" :to="localePath('/tools/recommend')">{{ t('portfolio.allRecommendations') }}</NuxtLink>
    </template>
    <ReworkState v-if="state === 'loading' || state === 'idle'" kind="loading" :lines="4" />
    <RecommendationPortfolioGrid v-else-if="snapshot && state === 'ready'" :modules="snapshot.modules" :expandable="detailed" :expanded-action="expandedAction" @toggle="toggle">
      <template #detail="{ card }">
        <ReworkState v-if="detailState === 'loading'" kind="loading" compact :lines="2" />
        <RecommendationPortfolioDetail v-else-if="detail && detailState === 'ready'" :detail="detail" />
        <ReworkState v-else kind="failed" compact :title="t('portfolio.states.unavailable')" :retry-label="t('portfolio.retry')" @retry="async () => { await toggle(card); await toggle(card); }" />
      </template>
    </RecommendationPortfolioGrid>
    <ReworkGate v-else-if="state === 'unbound'" need="binding" />
    <ReworkState v-else :kind="state === 'waiting' || state === 'missing' ? 'empty' : 'failed'" :title="t(`portfolio.states.${state}`)" :retry-label="t('portfolio.retry')" @retry="load(true)">
      <button v-if="detailed" type="button" class="rw-btn rw-btn--primary" @click="emit('generate')">{{ t("arcade.recommendNow") }}</button>
      <NuxtLink v-else class="rw-btn" :to="localePath({ path: '/tools/recommend', query: { mode: 'ordinary' } })">{{ t("rework.recommendTool.ordinary") }}</NuxtLink>
      <button v-if="['waiting', 'missing'].includes(state)" type="button" class="rw-btn" @click="load(true)">{{ t('portfolio.retry') }}</button>
    </ReworkState>
  </ReworkPanel>
</template>

<style scoped>
.portfolio-more { display: inline-flex; align-items: center; min-height: var(--hit); font-size: var(--fs-14); font-weight: 600; }
</style>
