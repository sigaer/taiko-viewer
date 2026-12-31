<script setup lang="ts">
import { portfolioLabel } from "~/utils/portfolioDisplay";
import { PORTFOLIO_MODULES, type PortfolioCard, type PortfolioModules } from '~/types/recommendation-portfolio';
import { difficultyLabelKey } from '~/utils/difficulty';
import { portfolioShortGoal } from '~/utils/portfolioGoal';

defineProps<{
  modules: PortfolioModules;
  expandable?: boolean;
  expandedAction?: string | null;
}>();
const emit = defineEmits<{ toggle: [card: PortfolioCard] }>();
const { t, locale } = useI18n();
const shortGoal = (card: PortfolioCard) => portfolioLabel(portfolioShortGoal(card, target => t('portfolio.stableShort', { target }), locale.value === 'ja' ? 'ja-JP' : 'zh-CN'), locale.value);
const localePath = useLocalePath();
const id = useId();
</script>

<template>
  <div class="portfolio-grid">
    <section v-for="module in PORTFOLIO_MODULES" :key="module" class="portfolio-module" :class="`portfolio-module--${module}`" :aria-labelledby="`${id}-${module}`" :data-module="module">
      <header class="portfolio-module__head">
        <h3 :id="`${id}-${module}`">{{ t(`portfolio.modules.${module}`) }}</h3>
        <span class="portfolio-module__count">{{ t('portfolio.moduleCount', { count: modules[module].length }) }}</span>
      </header>
      <ul class="portfolio-module__list">
        <li v-for="card in modules[module]" :key="card.actionId" class="portfolio-item" :data-action-id="card.actionId" :data-song-id="card.songId" :data-course="card.course">
          <div class="portfolio-row">
            <NuxtLink class="portfolio-row__title" :title="card.title" :to="localePath({ path: `/songs/${card.songId}`, query: { difficulty: String(card.course) } })">{{ card.title }}</NuxtLink>
            <span class="portfolio-row__difficulty" :data-course="card.course">{{ t(difficultyLabelKey(card.course)) }} <span class="num">★{{ card.stars }}</span></span>
            <span class="portfolio-row__goal" :title="portfolioLabel(card.goal, locale)" :data-target="card.target">{{ shortGoal(card) }}</span>
            <button v-if="expandable" type="button" class="portfolio-row__expand" :aria-label="t('portfolio.detailsFor', { title: card.title })" :aria-expanded="expandedAction === card.actionId" :aria-controls="`${id}-${card.actionId}`" @click="emit('toggle', card)">
              {{ t(expandedAction === card.actionId ? 'portfolio.collapse' : 'portfolio.details') }}
            </button>
          </div>
          <div v-if="expandable && expandedAction === card.actionId" :id="`${id}-${card.actionId}`" class="portfolio-item__detail">
            <slot name="detail" :card="card" />
          </div>
        </li>
      </ul>
      <p v-if="!modules[module].length" class="portfolio-module__empty">{{ t('portfolio.emptyModule') }}</p>
    </section>
  </div>
</template>

<style scoped>
.portfolio-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-5); min-width: 0; }
.portfolio-module { --module-accent: var(--link); min-width: 0; border-top: 3px solid var(--module-accent); }
.portfolio-module--flag { --module-accent: var(--viewer-constant-star); }
.portfolio-module--specialist { --module-accent: var(--viewer-success); }
.portfolio-module--crown { --module-accent: var(--viewer-warning); }
.portfolio-module__head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--sp-3); padding: var(--sp-3) 0 var(--sp-2); }
.portfolio-module__head h3 { margin: 0; color: var(--ink); font-size: var(--fs-16); font-weight: 700; }
.portfolio-module__count { color: var(--ink-3); font-size: var(--fs-13); font-variant-numeric: tabular-nums; }
.portfolio-module__list { list-style: none; margin: 0; padding: 0; }
.portfolio-item { min-width: 0; border-top: 1px solid var(--line); }
.portfolio-row { display: flex; align-items: center; gap: var(--sp-2); min-width: 0; min-height: var(--hit); padding: var(--sp-1) 0; font-size: var(--fs-14); }
.portfolio-row__title { flex: 1 1 8rem; min-width: 0; color: var(--ink); font-weight: 600; text-decoration: none; }
.portfolio-row__title, .portfolio-row__goal { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.portfolio-row__title:hover { color: var(--link); }
.portfolio-row__title:focus-visible, .portfolio-row__expand:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 3px; border-radius: var(--r-xs); }
.portfolio-row__difficulty { flex: none; white-space: nowrap; color: var(--ink-2); font-size: var(--fs-13); }
.portfolio-row__goal { flex: 0 0 auto; max-width: 46%; color: var(--ink-2); font-variant-numeric: tabular-nums; }
.portfolio-row__expand { flex: none; min-height: var(--hit); padding: 0 var(--sp-2); border: 0; border-radius: var(--r-xs); background: transparent; color: var(--link); font: inherit; cursor: pointer; }
.portfolio-row__expand:hover { background: var(--bg-sunk); }
.portfolio-item__detail { padding: var(--sp-3) 0 var(--sp-4); }
.portfolio-module__empty { margin: var(--sp-2) 0; color: var(--ink-3); font-size: var(--fs-14); }
@media (min-width: 768px) { .portfolio-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-5) var(--sp-6); } }
</style>
