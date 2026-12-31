<script setup lang="ts">
import { fields, difficulties, modes } from "~/types/random-v2-rating";
import type { queryExperiment } from "~/server/services/content/randomV2Catalog";
const props = defineProps<{ filter?: {region?: string; lang: string} }>();
const { t } = useI18n(),
  route = useRoute(),
  router = useRouter(),
  api = useViewerApiFetch(),
  localePath = useLocalePath();
const keys = ["keyword", "difficulty", "star", "dimension", "min", "max", "sortBy", "sortOrder"] as const;
const defaults = {
  keyword: "",
  difficulty: "",
  star: "",
  dimension: "mainConstant",
  min: "",
  max: "",
  sortBy: "mainConstant",
  sortOrder: "desc",
};
function readForm() {
  const state = Object.fromEntries(
    keys.map((k) => [k, String(route.query[k] ?? defaults[k])]),
  ) as typeof defaults;
  if (![...fields, "delta", "impact"].includes(state.sortBy)) state.sortBy = defaults.sortBy;
  if (!fields.some((k) => k === state.dimension)) state.dimension = defaults.dimension;
  return state;
}
const form = reactive(readForm());
watch(
  () => route.fullPath,
  () => Object.assign(form, readForm()),
);
function apply(page = 1) {
  const all = { ...route.query, ...form, page: String(page) };
  void router.push({
    path: route.path,
    query: Object.fromEntries(Object.entries(all).filter(([, v]) => v !== "")),
  });
}
const query = computed(() => ({
  ...readForm(),
  ...props.filter,
  page: Number(route.query.page) || 1,
  mode: route.query.mode,
  pageSize: 25,
}));
const { data, status, error, refresh } = await useAsyncData(
  () => "random-library-" + JSON.stringify(query.value),
  () =>
    api<ReturnType<typeof queryExperiment>>("/api/content/random-v2-constants", {
      query: query.value,
      retry: 0,
    }),
  { deep: false },
);
const pct = (n: number) => (n * 100).toFixed(1) + "%";
const fmt = (n: number) => n.toFixed(3);
const songTo = (id: number, d: string) =>
  localePath({ path: "/songs/" + id, query: { difficulty: String(difficulties.indexOf(d as "oni") + 3) } });
</script>
<template>
  <section class="rw-stack">
    <ReworkPageHeader :title="t('rv2.library')" />
    <form class="filters" @submit.prevent="apply()">
      <label>{{ t("rv2.keyword") }}<input v-model="form.keyword" class="rw-input" /></label>
      <label
        >{{ t("rv2.difficulty")
        }}<select v-model="form.difficulty" class="rw-select">
          <option value="">{{ t("rv2.all") }}</option>
          <option v-for="(d, i) in difficulties" :key="d" :value="d">{{ t("difficulty." + (i + 3)) }}</option>
        </select></label
      >
      <label
        >{{ t("rv2.star") }}<input v-model="form.star" class="rw-input" type="number" min="1" max="10"
      /></label>
      <label
        >{{ t("rv2.dimension")
        }}<select v-model="form.dimension" class="rw-select">
          <option v-for="k in fields" :key="k" :value="k">{{ t("rv2." + k) }}</option>
        </select></label
      >
      <label v-for="k in ['min', 'max'] as const" :key="k"
        >{{ t("rv2." + k) }}<input v-model="form[k]" class="rw-input" type="number" step="any"
      /></label>
      <label
        >{{ t("rv2.sort")
        }}<select v-model="form.sortBy" class="rw-select">
          <option v-for="k in [...fields, 'delta', 'impact']" :key="k" :value="k">{{ t("rv2." + k) }}</option>
        </select></label
      >
      <label
        >{{ t("rv2.order")
        }}<select v-model="form.sortOrder" class="rw-select">
          <option value="desc">{{ t("rv2.desc") }}</option>
          <option value="asc">{{ t("rv2.asc") }}</option>
        </select></label
      >
      <button class="rw-btn rw-btn--primary">{{ t("rv2.apply") }}</button>
    </form>
    <ReworkState v-if="status === 'pending'" kind="loading" />
    <ReworkState
      v-else-if="error"
      kind="failed"
      :title="t('rv2.' + (error.data?.data?.code || 'dataset_unavailable'))"
      @retry="refresh()"
    />
    <template v-else-if="data">
      <ReworkPanel :title="t('rv2.overview')">
        <p>{{ t("rv2.coverage", data.coverage) }}</p>
        <p v-for="(n, flag) in data.dataQuality" :key="flag">{{ t("rv2." + flag) }} · {{ n }}</p>
        <div v-for="m in modes" :key="m">
          <strong>{{ t("rv2." + m) }}</strong>
          <p>
            {{
              t("rv2.distribution", {
                delta: fmt(data.overview[m].meanDelta),
                up: pct(data.overview[m].up),
                down: pct(data.overview[m].down),
                same: pct(data.overview[m].unchanged),
              })
            }}
          </p>
          <NuxtLink
            v-if="data.overview[m].largest"
            class="rw-link"
            :to="songTo(data.overview[m].largest!.songId, data.overview[m].largest!.difficulty)"
          >
            {{ t("rv2.impact") }} · {{ data.overview[m].largest!.title }} ({{
              fmt(data.overview[m].largest!.delta)
            }})
          </NuxtLink>
        </div>
      </ReworkPanel>
      <ReworkPanel :title="t('rv2.' + query.mode)">
        <p v-if="!data.items.length">{{ t("rv2.empty") }}</p>
        <ol class="results">
          <li v-for="row in data.items" :key="row.songId + row.difficulty">
            <NuxtLink class="rw-link" :to="songTo(row.songId, row.difficulty)"
              >{{ row.title }} · {{ t("difficulty." + (difficulties.indexOf(row.difficulty) + 3)) }}</NuxtLink
            >
            <span v-for="k in fields.slice(0, 3)" :key="k">{{ t("rv2." + k) }} {{ fmt(row.mean[k]) }}</span>
            <span>{{ t("rv2." + query.dimension) }} Δ {{ fmt(row.delta) }}</span>
            <small v-if="row.flags.length">{{ row.flags.map((f) => t("rv2." + f)).join(" · ") }}</small>
          </li>
        </ol>
        <nav class="paging">
          <button class="rw-btn" :disabled="data.page <= 1" @click="apply(data.page - 1)">
            {{ t("rv2.prev") }}
          </button>
          {{ data.page }} / {{ Math.max(1, Math.ceil(data.total / data.pageSize)) }}
          <button
            class="rw-btn"
            :disabled="data.page * data.pageSize >= data.total"
            @click="apply(data.page + 1)"
          >
            {{ t("rv2.next") }}
          </button>
        </nav>
      </ReworkPanel>
    </template>
  </section>
</template>
<style scoped>
.filters {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr));
  gap: var(--sp-3);
  align-items: end;
}
.filters label {
  display: grid;
  gap: var(--sp-1);
  min-width: 0;
}
.filters input,
.filters select {
  width: 100%;
  min-width: 0;
}
.results {
  padding: 0;
  list-style: none;
}
.results li {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--sp-2) var(--sp-4);
  border-bottom: 1px solid var(--line);
  padding: var(--sp-3) 0;
  font-variant-numeric: tabular-nums;
}
.results a {
  flex: 1 1 14rem;
  overflow-wrap: anywhere;
}
.results small {
  width: 100%;
  color: var(--ink-2);
}
.paging {
  display: flex;
  gap: var(--sp-2);
  align-items: center;
}
</style>
