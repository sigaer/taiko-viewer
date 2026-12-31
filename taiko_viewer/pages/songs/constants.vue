<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import type { V2ConstantsDifficulty, V2ConstantsDimension, V2ConstantsPayload, V2ConstantsRange, V2ConstantsSortKey } from "~/types/content";
import { buildPageDescription } from "~/utils/seo";
import { withoutLocale } from "~/utils/rework/navigation";
import {
  CONSTANTS_PATH,
  DEFAULT_DIMENSION,
  constantRangeFromQuery,
  constantRangeQuery,
  formatBound,
  normalizeConstantRange,
  sameConstantRange
} from "~/utils/rework/constantQuery";

const { t } = useI18n();
const { chartQuery, showAll } = useChartRegion();
const apiFetch = useViewerApiFetch();
const route = useRoute();
const router = useRouter();

definePageMeta({
  contentLayout: "wide",
  pageTitleKey: "page.songs.v2Constants.title",
  pageDescKey: "page.songs.v2Constants.desc",
  navKey: "/songs/constants",
  hidePageHeader: true,
  breadcrumbs: [
    { labelKey: "nav.songs", to: "/songs" },
    { labelKey: "page.songs.v2Constants.title", to: "/songs/constants" }
  ]
});

useViewerSeo(() => ({
  title: t("page.songs.v2Constants.title"),
  description: buildPageDescription(t("page.songs.v2Constants.desc")),
  path: "/songs/constants",
  keywords: [
    t("page.songs.v2Constants.title"),
    t("page.songs.v2Constants.keyword")
  ],
  breadcrumbs: [
    { name: t("nav.home"), path: "/" },
    { name: t("nav.songs"), path: "/songs" },
    { name: t("page.songs.v2Constants.title"), path: "/songs/constants" }
  ]
}));

const originalQuery = () => {
  const q = route.query;
  const allowed = ['id','songName','difficulty','totalNotes','subConstant1','mainConstant','subConstant2','stamina','handspeed','burst','complex','rhythm'];
  return {
    keyword: String(q.keyword || ''),
    difficulty: (['hard','oni','edit'].includes(String(q.difficulty)) ? q.difficulty : '') as '' | V2ConstantsDifficulty,
    page: Math.max(1,Math.floor(Number(q.page)||1)),
    pageSize: [25,50,100].includes(Number(q.pageSize)) ? Number(q.pageSize) : 50,
    sortBy: (allowed.includes(String(q.sortBy)) ? q.sortBy : 'id') as V2ConstantsSortKey,
    sortOrder: q.sortOrder === 'desc' ? 'desc' as const : 'asc' as const
  };
};
const initial = originalQuery();
const keywordInput = ref(initial.keyword), keyword = ref(initial.keyword);
const difficulty = ref(initial.difficulty);
const page = ref(initial.page), pageSize = ref(initial.pageSize);
const sortBy = ref(initial.sortBy), sortOrder = ref(initial.sortOrder);
let searchTimer: ReturnType<typeof setTimeout> | null = null;

watch(keywordInput, (value) => {
  if (searchTimer) {
    clearTimeout(searchTimer);
  }
  // Back to the applied keyword (also "clear filters"): nothing to apply, and the page must not jump back to 1.
  if (value.trim() === keyword.value) return;
  searchTimer = setTimeout(() => {
    page.value = 1;
    keyword.value = value.trim();
  }, 300);
});

watch(chartQuery, () => {
  if (isOwnRoute()) page.value = 1;
  else if (withoutLocale(route.path) === CONSTANTS_PATH && route.query.page) void router.replace({ query: { ...route.query, page: undefined } });
});
watch([difficulty,pageSize], () => { page.value = 1; }, {flush:'sync'});

// ---------- Range filter: state in the URL (dimension, min, max), so SSR and the client start from the same
// filter and a filtered view can be shared. Inputs apply after 300 ms like the keyword; the column applies at once.
const initialRange = constantRangeFromQuery(route.query);
const range = shallowRef<V2ConstantsRange | null>(initialRange);
const boundText = (value: number | null | undefined) => (value === null || value === undefined ? "" : formatBound(value));
const rangeDimension = ref<V2ConstantsDimension>(initialRange?.dimension ?? DEFAULT_DIMENSION);
const rangeMin = ref(boundText(initialRange?.min));
const rangeMax = ref(boundText(initialRange?.max));
let rangeTimer: ReturnType<typeof setTimeout> | null = null;
const readRange = () => normalizeConstantRange({ dimension: rangeDimension.value, min: rangeMin.value, max: rangeMax.value });
const isOwnRoute = () => withoutLocale(route.path) === CONSTANTS_PATH && !['small','large','v1'].includes(String(route.query.mode));
function saveQuery() {
  if (!isOwnRoute()) return;
  const query = {...route.query,keyword:keyword.value || undefined,difficulty:difficulty.value || undefined,
    page:page.value===1 ? undefined:String(page.value),pageSize:pageSize.value===50 ? undefined:String(pageSize.value),
    sortBy:sortBy.value==='id'?undefined:sortBy.value,sortOrder:sortOrder.value==='asc'?undefined:sortOrder.value,
    dimension:undefined,min:undefined,max:undefined,...constantRangeQuery(range.value)};
  const location = {path:route.path,query};
  if (router.resolve(location).fullPath !== route.fullPath) void router.replace(location);
}
watch([keyword,difficulty,page,pageSize,sortBy,sortOrder,range], saveQuery);
const applyRange = (next: V2ConstantsRange | null) => {
  if (rangeTimer) clearTimeout(rangeTimer);
  rangeTimer = null;
  if (sameConstantRange(next, range.value)) return;
  range.value = next;
  page.value = 1;
};
watch([rangeMin, rangeMax], () => {
  if (rangeTimer) clearTimeout(rangeTimer);
  rangeTimer = setTimeout(() => applyRange(readRange()), 300);
});
watch(rangeDimension, () => applyRange(readRange()));
// Kept alive: follow only this page's own route (back / forward, a link from the search panel).
watch(
  () => route.fullPath,
  () => {
    if (!isOwnRoute()) return;
    const q = originalQuery();
    keywordInput.value = keyword.value = q.keyword;
    difficulty.value = q.difficulty;
    pageSize.value = q.pageSize;
    page.value = q.page;
    sortBy.value = q.sortBy;
    sortOrder.value = q.sortOrder;
    const next = constantRangeFromQuery(route.query);
    if (sameConstantRange(next, range.value)) return;
    if (rangeTimer) clearTimeout(rangeTimer);
    rangeTimer = null;
    range.value = next;
    rangeDimension.value = next?.dimension ?? DEFAULT_DIMENSION;
    rangeMin.value = boundText(next?.min);
    rangeMax.value = boundText(next?.max);
  }
);

onBeforeUnmount(() => {
  if (searchTimer) {
    clearTimeout(searchTimer);
  }
  if (rangeTimer) {
    clearTimeout(rangeTimer);
  }
});

const randomMode = computed(() => ['small','large'].includes(String(route.query.mode)));
const v1Mode = computed(() => route.query.mode === 'v1');
const emptyTable = (): V2ConstantsPayload => ({total:0,page:1,pageSize:50,generatedAt:'',fetchedAt:'',stale:false,items:[]});
const { data, pending, error, refresh } = await useAsyncData<V2ConstantsPayload>(
  "v2-constants-table",
  () => randomMode.value || v1Mode.value ? Promise.resolve(emptyTable()) :
    apiFetch("/api/content/v2-constants", {
      query: {
        ...chartQuery.value,
        keyword: keyword.value,
        difficulty: difficulty.value,
        page: page.value,
        pageSize: pageSize.value,
        sortBy: sortBy.value,
        sortOrder: sortOrder.value,
        ...constantRangeQuery(range.value)
      }
    }),
  {
    watch: [chartQuery, randomMode, v1Mode, keyword, difficulty, page, pageSize, sortBy, sortOrder, range],
    default: emptyTable
  }
);

const filtered = computed(() =>
  Boolean(keywordInput.value.trim() || keyword.value || difficulty.value || range.value || rangeMin.value.trim() || rangeMax.value.trim())
);
const clearFilters = () => {
  if (searchTimer) clearTimeout(searchTimer);
  keywordInput.value = "";
  keyword.value = "";
  difficulty.value = "";
  page.value = 1;
  rangeDimension.value = DEFAULT_DIMENSION;
  rangeMin.value = "";
  rangeMax.value = "";
  applyRange(null);
};
</script>

<template>
  <div class="rw-stack">
  <ReworkRegionSelect v-model:show-all="showAll" allow-all />
  <nav class="mode-nav" :aria-label="t('rv2.mode')">
    <NuxtLink v-for="m in ['original','small','large','v1']" :key="m" class="rw-btn"
      :aria-current="(route.query.mode || 'original') === m ? 'page' : undefined"
      :to="{path:route.path,query:{...route.query,mode:m === 'original' ? undefined : m,page:undefined}}">
      {{ m === 'v1' ? t('page.songs.v1Constants.title') : t('rv2.' + m) }}
    </NuxtLink>
  </nav>
  <ReworkConstantsRandomLibrary v-if="randomMode" :filter="chartQuery" />
  <ReworkConstantsV1Table v-else-if="v1Mode" :filter="chartQuery" />
  <ReworkConstantsTable v-else
    v-model:keyword-input="keywordInput"
    v-model:difficulty="difficulty"
    v-model:page="page"
    v-model:page-size="pageSize"
    v-model:sort-by="sortBy"
    v-model:sort-order="sortOrder"
    v-model:range-dimension="rangeDimension"
    v-model:range-min="rangeMin"
    v-model:range-max="rangeMax"
    :range-active="range?.dimension ?? null"
    :payload="data"
    :pending="pending"
    :failed="Boolean(error)"
    :filtered="filtered"
    @retry="refresh()"
    @clear="clearFilters"
  />
  </div>
</template>
<style scoped>
.mode-nav { display:flex; flex-wrap:wrap; gap:var(--sp-2); }
.mode-nav [aria-current] { color:var(--emph-num); border-color:currentColor; }
</style>
