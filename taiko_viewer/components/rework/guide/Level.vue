<script setup lang="ts">
// ReworkGuideLevel — /guide/:difficulty/:level (slice F; frozen design: Guide.vue). Content and order as before:
// the distribution of the seven ratings plus unrated and total, then one row per tag that opens its charts (loaded on first open,
// failed → retry, empty). Narrow screens stack the same cells under the song title. An open tag
// mounts GUIDE_ROW_STEP rows at a time (V1.3 budget), "show more" adds the next ones.
import type { PropType } from "vue";
import type { GuideSummaryTable, GuideTagItem } from "~/types/content";

type Row = { rowKey: string; id: number; title: string; count: number };
type Column = { prop: string; label: string };

const props = defineProps({
  difficulty: { type: Number, required: true },
  level: { type: Number, required: true },
  /** star pages of this difficulty (GUIDE_DIFFICULTY_OPTIONS max) */
  levels: { type: Number, default: 0 },
  summary: { type: Object as PropType<GuideSummaryTable>, required: true },
  summaryColumns: { type: Array as PropType<Column[]>, required: true },
  rows: { type: Array as PropType<Row[]>, required: true },
  expanded: { type: Array as PropType<number[]>, required: true },
  loading: { type: Array as PropType<number[]>, required: true },
  errors: { type: Object as PropType<Record<number, boolean>>, required: true },
  items: { type: Object as PropType<Record<number, { items: GuideTagItem[] } | undefined>>, required: true }
});
const emit = defineEmits<{ toggle: [row: Row]; retry: [row: Row] }>();
const { t, locale } = useI18n();
const localePath = useLocalePath();
const uid = useId();
const GUIDE_ROW_STEP = 30;
const shown = reactive<Record<number, number>>({});
const tagItems = (id: number) => props.items[id]?.items || [];
const visible = (id: number) => tagItems(id).slice(0, shown[id] || GUIDE_ROW_STEP);
const more = (id: number) => (shown[id] = (shown[id] || GUIDE_ROW_STEP) + GUIDE_ROW_STEP);
const toneOf = (id: number) => (id <= 2 ? "over" : id === 6 || id === 7 ? "under" : "mid");
</script>

<template>
  <div class="gl">
    <nav v-if="levels > 1" class="gl-levels" :aria-label="t(`difficulty.${difficulty}`)">
      <NuxtLink v-for="n in levels" :key="n" custom :to="localePath(`/guide/${difficulty}/${n}`)">
        <template #default="{ href, navigate }">
          <a :href="href" class="num" :aria-current="n === level ? 'page' : undefined" :aria-label="t('rework.guidePage.levelAria', { difficulty: t(`difficulty.${difficulty}`), level: n })" @click="navigate">★{{ n }}</a>
        </template>
      </NuxtLink>
    </nav>

    <ReworkPanel :title="t('guide.difficultyDistribution')">
      <dl class="gl-dist" :aria-label="t('page.guide.detail.summaryLabel')">
        <div v-for="column in summaryColumns" :key="column.prop" :class="{ 'is-total': column.prop === 'total' }">
          <dt>{{ column.label }}</dt>
          <dd class="num">{{ summary[column.prop as keyof GuideSummaryTable] ?? "—" }}</dd>
        </div>
      </dl>
    </ReworkPanel>

    <ReworkPanel :title="t('guide.detailTable')">
      <ul class="gl-tags">
        <li v-for="row in rows" :key="row.rowKey" class="gl-tag" :class="`is-${toneOf(row.id)}`">
          <h3 class="gl-tag__head">
            <button
              :id="`${uid}-${row.id}-btn`"
              type="button"
              class="gl-tag__toggle"
              :aria-expanded="expanded.includes(row.id)"
              :aria-controls="`${uid}-${row.id}`"
              @click="emit('toggle', row)"
            >
              <ReworkIcon name="forward" class="gl-tag__chev" />
              <span class="gl-tag__title">{{ row.title }}</span>
              <span class="gl-tag__count num">{{ row.count }}</span>
            </button>
          </h3>
          <div v-if="expanded.includes(row.id)" :id="`${uid}-${row.id}`" class="gl-tag__body" role="region" :aria-labelledby="`${uid}-${row.id}-btn`">
            <ReworkState v-if="loading.includes(row.id)" kind="loading" :lines="4" compact />
            <ReworkState v-else-if="errors[row.id]" kind="failed" :title="t('guide.loadFailed')" :retry-label="t('common.retry')" compact @retry="emit('retry', row)" />
            <ReworkState v-else-if="!tagItems(row.id).length" kind="empty" :title="t('guide.empty')" compact />
            <template v-else>
              <div class="gl-scroll" tabindex="0" role="region" :aria-label="row.title">
                <table class="gl-items" role="table" :aria-label="row.title">
                  <thead role="rowgroup">
                    <tr role="row">
                      <th scope="col" role="columnheader">{{ t("page.guide.detail.columns.tag") }}</th>
                      <th scope="col" role="columnheader">BPM</th>
                      <th scope="col" role="columnheader">{{ t("page.guide.detail.columns.category") }}</th>
                      <th scope="col" role="columnheader">{{ t("page.guide.detail.columns.attribute") }}</th>
                      <th scope="col" role="columnheader">{{ t("page.guide.detail.columns.feature") }}</th>
                      <th scope="col" role="columnheader">{{ t("page.guide.detail.columns.noteCount") }}</th>
                    </tr>
                  </thead>
                  <tbody role="rowgroup">
                    <tr v-for="item in visible(row.id)" :key="item.rowKey" role="row">
                      <th scope="row" role="rowheader">
                        <NuxtLink v-if="item.course" class="rw-link" :to="localePath({ path: '/songs/' + item.id, query: { difficulty: String(item.course) } })">
                          {{ item.title }}<span v-if="item.course === 5">（{{ t('ds.diff.ura') }}）</span>
                        </NuxtLink>
                        <template v-else>{{ item.title }}</template>
                      </th>
                      <td role="cell" class="num gl-items__bpm"><span class="gl-items__label" aria-hidden="true">BPM</span>{{ item.bpm }}</td>
                      <td role="cell" class="gl-items__genre">{{ item.genre ? t('rework.library.genre.' + item.genre) : item.category }}</td>
                      <td role="cell" class="gl-items__tags" :class="{ 'is-empty': item.tag === '—' }">{{ item.tag }}</td>
                      <td role="cell" class="gl-items__feature">
                        <span v-if="item.feature"><strong v-if="locale === 'ja'">{{ t('arcade.guide.practice') }}</strong>{{ item.feature }}</span>
                        <details v-if="item.original">
                          <summary>{{ t('arcade.guide.original') }}</summary>
                          <p lang="zh-CN">{{ item.original }}</p>
                        </details>
                        <span v-else-if="!item.feature">{{ t('arcade.guide.noComment') }}</span>
                      </td>
                      <td role="cell" class="num gl-items__notes"><span class="gl-items__label" aria-hidden="true">{{ t("page.guide.detail.columns.noteCount") }}</span>{{ item.noteCount }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div v-if="tagItems(row.id).length > visible(row.id).length" class="gl-more">
                <span class="rw-count">{{ visible(row.id).length }} / {{ tagItems(row.id).length }}</span>
                <button type="button" class="rw-btn rw-btn--sm" @click="more(row.id)">{{ t("rework.guidePage.more") }}</button>
              </div>
            </template>
          </div>
        </li>
      </ul>
    </ReworkPanel>
  </div>
</template>

<style scoped>
.gl-items__feature summary {
  display: list-item;
  width: fit-content;
  min-height: var(--hit);
  padding-block: var(--sp-3);
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}
.gl-items__feature summary:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.gl-items__feature p {
  margin: 0 0 var(--sp-2);
  padding-left: var(--sp-3);
  border-left: 2px solid var(--line-strong);
  white-space: pre-line;
}
.gl {
  container-type: inline-size;
  display: grid;
  gap: var(--sp-5);
  min-width: 0;
  font-family: var(--font-ui);
  color: var(--ink);
}
.gl-levels {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.gl-levels a {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 52px;
  min-height: var(--hit);
  padding: 0 var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-ctl);
  color: var(--ink);
  text-decoration: none;
}
.gl-levels a[aria-current="page"] {
  border-color: var(--selected-line);
  background: var(--selected-bg);
  color: var(--selected-ink);
  font-weight: 700;
}
.gl-levels a:focus-visible,
.gl-scroll:focus-visible,
.gl-tag__toggle:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.gl-scroll {
  overflow-x: auto;
  min-width: 0;
}
.gl-dist {
  display: grid;
  grid-template-columns: repeat(9, minmax(0, 1fr));
  margin: 0;
  text-align: center;
}
.gl-dist dt {
  padding: var(--sp-2) 0;
  border-bottom: 1px solid var(--line);
  font-size: var(--fs-13);
  font-weight: 600;
  color: var(--ink-2);
}
.gl-dist dd {
  margin: 0;
  padding-block: var(--sp-2);
  font-size: var(--fs-22);
  font-weight: 700;
}
.gl-dist .is-total {
  border-left: 1px solid var(--line-strong);
}
@container (max-width: 620px) {
  .gl-dist {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .gl-dist > div:nth-child(n+4) {
    border-top: 1px solid var(--line);
  }
  .gl-dist dt {
    border: 0;
    padding-bottom: 0;
  }
  .gl-dist dd {
    padding-top: var(--sp-1);
    font-size: var(--fs-18);
  }
  .gl-dist .is-total {
    border-left: 0;
    color: var(--selected-ink);
  }
}

.gl-tags {
  margin: 0 calc(var(--sp-5) * -1);
  padding: 0;
  list-style: none;
  border-top: 1px solid var(--line);
}
.gl-tag {
  border-bottom: 1px solid var(--line);
}
.gl-tag:last-child {
  border-bottom: 0;
}
.gl-tag__head {
  margin: 0;
  font-size: inherit;
}
.gl-tag__toggle {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--sp-3);
  width: 100%;
  min-height: 52px;
  padding: 0 var(--sp-5);
  border: 0;
  border-left: 3px solid transparent;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: var(--fs-16);
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
.gl-tag.is-over .gl-tag__toggle {
  border-left-color: var(--danger);
}
.gl-tag.is-under .gl-tag__toggle {
  border-left-color: var(--info-line);
}
.gl-tag__toggle:hover {
  background: var(--bg-sunk);
}
.gl-tag__chev {
  width: 18px;
  height: 18px;
  color: var(--ink-3);
}
.gl-tag__toggle[aria-expanded="true"] .gl-tag__chev {
  transform: rotate(90deg);
}
@media (prefers-reduced-motion: no-preference) {
  .gl-tag__chev {
    transition: transform var(--dur-1);
  }
}
.gl-tag__count {
  min-width: 3ch;
  text-align: right;
  color: var(--ink-2);
}
.gl-tag__body {
  container-type: inline-size;
  padding: 0 var(--sp-5) var(--sp-4);
}
.gl-items {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: var(--fs-14);
  line-height: var(--lh-body);
}
.gl-items th,
.gl-items td {
  padding: var(--sp-2) var(--sp-3);
  border-bottom: 1px solid var(--line);
  text-align: left;
  vertical-align: top;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: normal;
}
.gl-items th {
  font-weight: 600;
}
.gl-items thead th {
  font-size: var(--fs-13);
  color: var(--ink-2);
}
.gl-items thead th:nth-child(1) { width: 20%; }
.gl-items thead th:nth-child(2) { width: 10%; }
.gl-items thead th:nth-child(3) { width: 12%; }
.gl-items thead th:nth-child(4) { width: 14%; }
.gl-items thead th:nth-child(6) { width: 11%; }
.gl-items td.gl-items__feature,
.gl-items td.gl-items__notes {
  white-space: pre-line;
}
.gl-items__feature {
  color: var(--ink-2);
}
.gl-items__feature strong {
  display: block;
  margin-bottom: var(--sp-1);
  font-size: var(--fs-13);
  color: var(--ink);
}
.gl-items__label {
  display: none;
}
.gl-more {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--sp-3);
  margin-top: var(--sp-3);
}
/* Keep the native column headers accessible when a narrow panel reflows the cells. */
@container (max-width: 899px) {
  .gl-items,
  .gl-items tbody {
    display: block;
  }
  .gl-items thead {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .gl-items tbody tr {
    display: grid;
    grid-template-columns: fit-content(32%) minmax(0, 1fr) fit-content(42%);
    grid-template-areas:
      "song song song"
      "bpm genre notes"
      "tags tags tags"
      "feature feature feature";
    gap: var(--sp-2) var(--sp-3);
    padding-block: var(--sp-4);
    border-top: 1px solid var(--line);
  }
  .gl-items th,
  .gl-items td {
    min-width: 0;
    padding: 0;
    border: 0;
    font-size: var(--fs-13);
    color: var(--ink-2);
  }
  .gl-items tbody th {
    grid-area: song;
    font-size: var(--fs-16);
  }
  .gl-items__label {
    display: inline;
    margin-inline-end: 0.35em;
  }
  .gl-items__bpm { grid-area: bpm; }
  .gl-items__genre { grid-area: genre; }
  .gl-items td.gl-items__notes {
    grid-area: notes;
    text-align: right;
  }
  .gl-items__tags { grid-area: tags; }
  .gl-items__tags.is-empty { display: none; }
  .gl-items td.gl-items__feature {
    grid-area: feature;
    font-size: var(--fs-14);
    color: var(--ink);
  }
  .gl-items__feature summary {
    color: var(--ink-2);
  }
}
@media (max-width: 767px) {
  .gl-tags {
    margin: 0 calc(var(--sp-4) * -1);
  }
  .gl-tag__toggle {
    padding: 0 var(--sp-4);
  }
  .gl-tag__body {
    padding: 0 var(--sp-4) var(--sp-4);
  }
}
</style>
