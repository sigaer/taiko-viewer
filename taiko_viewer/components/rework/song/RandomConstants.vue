<script setup lang="ts">
import { fields, modes } from "~/types/random-v2-rating";
import type { Statistics } from "~/types/random-v2-rating";
import type { queryExperiment } from "~/server/services/content/randomV2Catalog";
const props = defineProps<{ songId: number; difficulty: string }>();
const { t } = useI18n(),
  api = useViewerApiFetch();
const expanded = ref(false);
const key = computed(() => ["random-v2-detail", props.songId, props.difficulty].join("-"));
const { data, status, error, refresh } = await useAsyncData(
  key,
  () =>
    expanded.value
      ? api<ReturnType<typeof queryExperiment>>("/api/content/random-v2-constants", {
          query: { songId: props.songId, difficulty: props.difficulty },
          retry: 0,
        })
      : Promise.resolve(null),
  { watch: [expanded], deep: false },
);
const row = computed(() =>
  data.value?.items.find((r) => r.songId === props.songId && r.difficulty === props.difficulty),
);
const stats: (keyof Statistics)[] = [
  "mean",
  "median",
  "std",
  "p10",
  "p25",
  "p75",
  "p90",
  "min",
  "max",
  "probability",
  "ciLow",
  "ciHigh",
];
const format = (n: number | undefined) => (n == null ? "—" : n.toFixed(3));
</script>
<template>
  <details class="random-detail" @toggle="expanded = ($event.target as HTMLDetailsElement).open">
    <summary>{{ t("rv2.panel") }}</summary>
    <template v-if="expanded">
      <ReworkState v-if="status === 'pending'" kind="loading" compact />
      <ReworkState
        v-else-if="error"
        kind="failed"
        compact
        :title="t('rv2.' + (error.data?.data?.code || 'dataset_unavailable'))"
        @retry="refresh()"
      />
      <p v-else-if="!row">{{ t("rv2." + (data?.missingReason || "not_simulated")) }}</p>
      <template v-else>
        <p v-if="row.flags.length">{{ row.flags.map((f) => t("rv2." + f)).join(" · ") }}</p>
        <table>
          <thead>
            <tr>
              <th>{{ t("rv2.dimension") }}</th>
              <th>{{ t("rv2.baseline") }}</th>
              <th v-for="m in modes" :key="m">{{ t("rv2." + m) }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="k in fields.slice(0, 3)" :key="k">
              <th>{{ t("rv2." + k) }}</th>
              <td>{{ format(row.original[k]) }}</td>
              <td v-for="m in modes" :key="m">{{ format(row[m]?.[k].mean) }}</td>
            </tr>
          </tbody>
        </table>
        <p>{{ t("rv2.ciDescription", { n: data?.samplesPerMode }) }}</p>
        <details v-for="k in fields" :key="k">
          <summary>{{ t("rv2." + k) }}</summary>
          <table>
            <thead>
              <tr>
                <th>{{ t("rv2.stat") }}</th>
                <th v-for="m in modes" :key="m">{{ t("rv2." + m) }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="s in stats" :key="s">
                <th>{{ t("rv2." + s) }}</th>
                <td v-for="m in modes" :key="m">
                  {{
                    s === "probability"
                      ? ((row[m]?.[k][s] ?? 0) * 100).toFixed(1) + "%"
                      : format(row[m]?.[k][s])
                  }}
                </td>
              </tr>
              <tr>
                <th>{{ t("rv2.delta") }}</th>
                <td v-for="m in modes" :key="m">{{ format(row[m]![k].mean - row.original[k]) }}</td>
              </tr>
            </tbody>
          </table>
        </details>
      </template>
    </template>
  </details>
</template>
<style scoped>
.random-detail {
  margin-top: var(--sp-4);
  border-top: 1px solid var(--line);
}
summary {
  padding: var(--sp-3) 0;
  cursor: pointer;
  font-weight: 650;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}
th,
td {
  padding: var(--sp-2);
  text-align: end;
  border-bottom: 1px solid var(--line);
}
th:first-child {
  text-align: start;
}
</style>
