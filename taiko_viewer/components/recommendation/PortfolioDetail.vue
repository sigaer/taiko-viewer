<script setup lang="ts">
import { portfolioLabel, portfolioExplanation } from "~/utils/portfolioDisplay";
import { computed } from 'vue';
import type { PortfolioDetail } from '~/types/recommendation-portfolio';
import { portfolioEvidenceRows, portfolioFactGroups } from '~/utils/portfolioEvidence';
import { formatScoreRank } from '~/utils/scoreRank';


const props = defineProps<{ detail: PortfolioDetail }>();
const { t, locale } = useI18n();
const rows = computed(() => portfolioEvidenceRows(props.detail));
const groups = computed(() => portfolioFactGroups(props.detail));
const numeric = (value: number | null) => value === null ? t('portfolio.availability.missing') : value.toLocaleString(locale.value === 'ja' ? 'ja-JP' : 'zh-CN');
const dimension = (value: string) => ['stamina', 'speed', 'burst', 'rhythm', 'complex', 'accuracy_power'].includes(value) ? t(`portfolio.axes.${value}`) : value;
const translated = ['ready_now', 'reasonable_stretch', 'Growth', 'Stretch', 'Comfort', 'Overreach', 'none', 'clear', 'full_combo',
  'dondaful_combo', 'pass_gauge', 'no_misses', 'all_good', 'verified_attempts', 'core_assessment', 'direct', 'similar',
  'demonstrated_complex_demand', 'observed_speed_floor', 'high', 'medium', 'low', '巩固', '挑战', '进阶', '突破'];
const evidenceValue = (key: string, value: string | number | boolean | null) => {
  if (value === null) return t('portfolio.availability.missing');
  if (key === 'observedRank' || key === 'targetRank') return formatScoreRank(Number(value), locale.value);
  if (key === 'dimension') return dimension(String(value));
  if (typeof value === 'boolean') return t(value ? 'portfolio.yes' : 'portfolio.no');
  if (translated.includes(String(value))) return t(`portfolio.values.${value}`);
  return typeof value === 'number' ? numeric(value) : portfolioLabel(String(value), locale.value);
};
</script>

<template>
  <div class="portfolio-detail">
    <h4 v-if="detail.card.module !== 'crown'">{{ t('portfolio.frozenAction') }}</h4>
    <dl v-if="detail.card.module !== 'crown'" class="portfolio-detail__facts">
      <template v-if="detail.card.module === 'pb' || detail.card.module === 'flag'">
        <div><dt>{{ t('portfolio.currentScore') }}</dt><dd class="num">{{ numeric(detail.card.currentScore) }}</dd></div>
        <div><dt>{{ t(detail.card.module === 'pb' ? 'portfolio.stableTarget' : 'portfolio.scoreline') }}</dt><dd class="num">{{ numeric(detail.card.target) }}</dd></div>
        <div v-if="detail.card.module === 'pb'"><dt>{{ t('portfolio.challenge') }}</dt><dd class="num">{{ numeric(detail.card.challenge) }}</dd></div>
        <div><dt>{{ t('portfolio.scoreGap') }}</dt><dd class="num">{{ numeric(detail.card.scoreGap) }}</dd></div>
      </template>
      <template v-else-if="detail.card.module === 'specialist'">
        <div><dt>{{ t('portfolio.currentStatus') }}</dt><dd>{{ portfolioLabel(detail.card.status, locale) }}</dd></div>
        <div><dt>{{ t('portfolio.targetStatus') }}</dt><dd>{{ portfolioLabel(detail.card.goal, locale) }}</dd></div>
      </template>
    </dl>
    <h4>{{ t(`portfolio.legacyBasis.${detail.card.module}`) }}</h4>
    <dl class="portfolio-detail__facts">
      <div v-for="row in rows" :key="row.key"><dt>{{ t(`portfolio.evidence.${row.key}`) }}</dt><dd>{{ evidenceValue(row.key, row.value) }}</dd></div>
      <div v-if="detail.weakDimensions.length"><dt>{{ t('portfolio.weakDimensions') }}</dt><dd>{{ detail.weakDimensions.map(dimension).join(' · ') }}</dd></div>
    </dl>
    <div class="portfolio-detail__groups">
      <section v-for="group in groups" :key="group.source" :data-source="group.source">
        <h4>{{ t(`portfolio.sources.${group.source}`) }}</h4>
        <dl>
          <div v-for="{ key, fact } in group.rows" :key="key" :data-fact="key">
            <dt>{{ t(`portfolio.facts.${key}`) }}</dt>
            <dd v-if="fact.status !== 'available'">{{ t(`portfolio.availability.${fact.status}`) }}</dd>
            <dd v-else-if="typeof fact.value === 'object'" class="num">
              <span v-for="q in (['q25','q50','q75'] as const)" :key="q">{{ q.toUpperCase() }} {{ numeric(fact.value[q]) }} </span>
              <small>{{ t('portfolio.sample', { n: numeric(fact.value.players), ess: numeric(fact.value.ess) }) }}</small>
            </dd>
            <dd v-else>{{ evidenceValue(key, fact.value) }}</dd>
          </div>
        </dl>
      </section>
    </div>
    <details class="portfolio-detail__reason">
      <summary>{{ t('portfolio.reason') }}</summary>
      <p>{{ locale === 'ja' ? portfolioExplanation(detail) : detail.reason || t('portfolio.availability.missing') }}</p>
      <details v-if="locale === 'ja' && (detail.reason || detail.summary)">
        <summary>{{ t('arcade.portfolioOriginal') }}</summary>
        <p lang="zh-CN">{{ detail.reason }}</p>
        <p v-if="detail.summary" lang="zh-CN">{{ detail.summary }}</p>
      </details>
      <p>{{ t('portfolio.versionInfo', { model: detail.modelVersion || t('portfolio.availability.missing'),
        revision: detail.evidenceRevision.format }) }}</p>
      <p v-if="locale !== 'ja' && detail.summary">{{ detail.summary }}</p>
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
.portfolio-detail__groups { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%, 15rem),1fr)); gap: var(--sp-3); margin-top: var(--sp-3); }
.portfolio-detail__groups section { min-width: 0; border-top: 1px solid var(--line); padding-top: var(--sp-2); }
.portfolio-detail h4 { font-size: inherit; margin: 0 0 var(--sp-2); color: var(--ink); }
.portfolio-detail > dl + h4 { margin-top: var(--sp-3); }
.portfolio-detail__groups dl { display: grid; gap: var(--sp-2); margin: 0; }
.portfolio-detail__groups dd span { display: inline-block; margin-inline-end: .5em; }
.portfolio-detail__groups small { display: block; color: var(--ink-2); }
.portfolio-detail__reason { margin-top: var(--sp-3); border-top: 1px solid var(--line); }
.portfolio-detail__reason summary { min-height: var(--hit); display: flex; align-items: center; color: var(--link); cursor: pointer; }
.portfolio-detail__reason summary:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 3px; }
.portfolio-detail__reason p { margin: 0 0 var(--sp-2); line-height: var(--lh-body); }
</style>
