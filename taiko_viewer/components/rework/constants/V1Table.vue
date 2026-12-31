<script setup lang="ts">
// V1 定数表 (pages/songs/constants.vue, ?mode=v1): the rating catalogue's 魔王 / 里 constants with the four ability
// values. Keyword, difficulty, sort and page live in the URL; the server filters, sorts and pages. Below 768 px the
// id and ability columns are dropped.
import type { V1ConstantsPayload, V1ConstantsSortKey } from "~/types/content";
import { V1_ASCENDING_FIRST, V1_SORT_KEYS } from "~/utils/v1Constants";

const props = defineProps<{ filter?: {region?: string; lang: string} }>();
const { t, locale } = useI18n(),
  route = useRoute(),
  router = useRouter(),
  api = useViewerApiFetch(),
  localePath = useLocalePath();

function read() {
  const q = route.query;
  const sortBy = V1_SORT_KEYS.includes(q.sortBy as V1ConstantsSortKey) ? (q.sortBy as V1ConstantsSortKey) : "constant";
  return {
    keyword: String(q.keyword || "").trim(),
    difficulty: q.difficulty === "oni" || q.difficulty === "edit" ? q.difficulty : "",
    sortBy,
    sortOrder: q.sortOrder === "asc" || q.sortOrder === "desc" ? q.sortOrder : V1_ASCENDING_FIRST.includes(sortBy) ? "asc" : "desc",
    page: Math.max(1, Math.floor(Number(q.page) || 1))
  };
}
// The page is kept alive: follow the URL only while it shows this view.
const state = shallowRef(read());
const keywordInput = ref(state.value.keyword);
watch(
  () => route.fullPath,
  () => {
    if (route.query.mode !== "v1") return;
    state.value = read();
    keywordInput.value = state.value.keyword;
  }
);
function go(patch: Partial<ReturnType<typeof read>>) {
  const next = { ...state.value, page: 1, ...patch };
  void router.push({
    path: route.path,
    query: {
      mode: "v1",
      keyword: next.keyword || undefined,
      difficulty: next.difficulty || undefined,
      sortBy: next.sortBy === "constant" ? undefined : next.sortBy,
      sortOrder: next.sortOrder === (V1_ASCENDING_FIRST.includes(next.sortBy) ? "asc" : "desc") ? undefined : next.sortOrder,
      page: next.page > 1 ? String(next.page) : undefined
    }
  });
}
const sort = (key: V1ConstantsSortKey) =>
  go(state.value.sortBy === key
    ? { sortOrder: state.value.sortOrder === "asc" ? "desc" : "asc" }
    : { sortBy: key, sortOrder: V1_ASCENDING_FIRST.includes(key) ? "asc" : "desc" });
const ariaSort = (key: V1ConstantsSortKey) => (state.value.sortBy === key ? (state.value.sortOrder === "asc" ? "ascending" : "descending") : "none");

const { data, status, error, refresh } = await useAsyncData(
  () => "v1-constants-" + JSON.stringify([state.value, props.filter]),
  () => api<V1ConstantsPayload>("/api/content/v1-constants", { query: { ...state.value, ...props.filter, pageSize: 50 }, retry: 0 }),
  { deep: false }
);
const pages = computed(() => Math.max(1, Math.ceil((data.value?.total || 0) / (data.value?.pageSize || 50))));

const COLUMNS: { key: V1ConstantsSortKey; cls: string }[] = [
  { key: "songName", cls: "c-song" },
  { key: "id", cls: "c-id" },
  { key: "difficulty", cls: "c-diff" },
  { key: "constant", cls: "c-main" },
  { key: "totalNotes", cls: "c-notes" },
  { key: "stamina", cls: "c-dim" },
  { key: "speed", cls: "c-dim" },
  { key: "rhythm", cls: "c-dim" },
  { key: "complex", cls: "c-dim" }
];
const DIMS = ["stamina", "speed", "rhythm", "complex"] as const;
/** 9.9 / 10.1 / 9.25: two decimals at most, one at least. */
const constant = (value: number) => value.toFixed(2).replace(/0$/, "");
const metric = (value: number | null) => (value === null ? "—" : value.toFixed(2));
const songTo = (id: number, difficulty: string) => localePath({ path: "/songs/" + id, query: { difficulty: difficulty === "oni" ? "4" : "5" } });
</script>

<template>
  <section class="rw-stack">
    <ReworkPageHeader :title="t('page.songs.v1Constants.title')" />
    <form class="v1-filters" role="search" @submit.prevent="go({ keyword: keywordInput.trim() })">
      <input v-model="keywordInput" class="rw-input v1-search" type="search" enterkeyhint="search" autocomplete="off" spellcheck="false" :aria-label="t('rv2.keyword')" :placeholder="t('page.songs.v1Constants.searchPlaceholder')" />
      <select class="rw-select" :value="state.difficulty" :aria-label="t('rv2.difficulty')" @change="go({ keyword: keywordInput.trim(), difficulty: ($event.target as HTMLSelectElement).value })">
        <option value="">{{ t("page.songs.v2Constants.allDifficulties") }}</option>
        <option value="oni">{{ t("difficulty.4") }}</option>
        <option value="edit">{{ t("difficulty.5") }}</option>
      </select>
      <button class="rw-btn rw-btn--primary">{{ t("rv2.apply") }}</button>
    </form>
    <ReworkState v-if="status === 'pending' && !data" kind="loading" />
    <ReworkState v-else-if="error" kind="failed" :title="t('page.songs.v1Constants.loadFailed')" @retry="refresh()" />
    <template v-else-if="data">
      <p class="v1-summary">{{ t("page.songs.v2Constants.summary", { total: data.total }) }}</p>
      <ReworkState v-if="!data.items.length" kind="empty" :title="t('page.songs.v1Constants.empty')" />
      <div v-else class="v1-card" :aria-busy="status === 'pending'">
        <table class="v1-table">
          <thead>
            <tr>
              <th v-for="column in COLUMNS" :key="column.key" scope="col" :class="column.cls" :aria-sort="ariaSort(column.key)">
                <button type="button" @click="sort(column.key)">
                  {{ t("page.songs.v1Constants.columns." + column.key) }}<span v-if="state.sortBy === column.key" aria-hidden="true">{{ state.sortOrder === "asc" ? " ↑" : " ↓" }}</span>
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in data.items" :key="row.id + row.difficulty">
              <td class="c-song">
                <NuxtLink class="v1-song" :to="songTo(row.id, row.difficulty)">
                  <DsSongCell :song-id="row.id" :title="locale === 'ja' ? row.songNameJp || row.songName : row.songName" :title-lang="locale === 'ja' && row.songNameJp ? 'ja' : 'zh-CN'" cover-size="sm" />
                </NuxtLink>
                <small v-if="row.matchedAlias">{{ row.matchedAlias }}</small>
              </td>
              <td class="c-id">{{ row.id }}</td>
              <td class="c-diff"><DsDiff :difficulty="row.difficulty === 'oni' ? 4 : 5" :show-constant="false" /></td>
              <td class="c-main">{{ constant(row.constant) }}</td>
              <td class="c-notes">{{ row.totalNotes }}</td>
              <td v-for="key in DIMS" :key="key" class="c-dim">{{ metric(row[key]) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <nav v-if="pages > 1" class="v1-paging">
        <button class="rw-btn" type="button" :disabled="data.page <= 1" @click="go({ page: data.page - 1 })">{{ t("rv2.prev") }}</button>
        <span>{{ data.page }} / {{ pages }}</span>
        <button class="rw-btn" type="button" :disabled="data.page >= pages" @click="go({ page: data.page + 1 })">{{ t("rv2.next") }}</button>
      </nav>
    </template>
  </section>
</template>

<style scoped>
.v1-filters {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
.v1-search {
  flex: 1 1 14rem;
  min-width: 0;
}
.v1-summary {
  margin: 0;
  color: var(--ink-2);
  font-size: var(--fs-13);
}
.v1-card {
  border: 1px solid var(--line);
  border-radius: var(--r-sheet);
  background: var(--surface);
  overflow: hidden;
}
.v1-card[aria-busy="true"] {
  opacity: 0.6;
}
.v1-table {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
  font-size: var(--fs-14);
}
.v1-table th,
.v1-table td {
  padding: var(--sp-2) var(--sp-3);
  border-bottom: 1px solid var(--line);
  text-align: right;
  white-space: nowrap;
}
.v1-table tbody tr:last-child td {
  border-bottom: 0;
}
.v1-table th {
  color: var(--ink-2);
  font-size: var(--fs-12);
  font-weight: 700;
}
.v1-table th button {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.v1-table th[aria-sort]:not([aria-sort="none"]) {
  color: var(--ink);
}
.v1-table .c-song {
  width: 100%;
  max-width: 0;
  text-align: left;
  white-space: normal;
}
.v1-table .c-diff {
  text-align: center;
}
.v1-table .c-main {
  color: var(--ink);
  font-weight: 800;
}
.v1-table .c-id,
.v1-table td.c-notes,
.v1-table td.c-dim {
  color: var(--ink-2);
}
.v1-song {
  display: block;
  min-width: 0;
  color: inherit;
  text-decoration: none;
}
.c-song small {
  display: block;
  margin-top: 2px;
  color: var(--ink-3);
  font-size: var(--fs-12);
}
.v1-paging {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  font-variant-numeric: tabular-nums;
}
@media (max-width: 767px) {
  .v1-table .c-id,
  .v1-table .c-dim {
    display: none;
  }
  .v1-table th,
  .v1-table td {
    padding-inline: var(--sp-2);
  }
}
</style>
