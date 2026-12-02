<script setup lang="ts">
import DsRadar from "~/components/ds/charts/Radar.vue";
import type { RandomRating } from "~/types/random-v2-rating";
const { t } = useI18n(),
  api = useViewerApiFetch(),
  localePath = useLocalePath();
const data = shallowRef<RandomRating | null>(null),
  pending = ref(false),
  failure = ref("");
const { imageUrl, loading: rendering, errorMessage: imageError, errorStatus: imageStatus, loadChart, invalidate } = useToolChartImage();
async function renderImage() {
  if (!data.value || rendering.value) return;
  await loadChart("/api/account/charts/v2-random-b20", { revision: data.value.scoreRevision, dataset: data.value.datasetVersion });
}
const generation = useState("account-binding-generation", () => 0);
let active = false,
  controller: AbortController | undefined;
async function load() {
  invalidate();
  controller?.abort();
  const request = new AbortController();
  controller = request;
  data.value = null;
  failure.value = "";
  pending.value = true;
  try {
    const result = await api<RandomRating>("/api/account/charts/v2-random-rating", {
      signal: request.signal,
      retry: 0,
    });
    if (!request.signal.aborted) data.value = result;
  } catch (e: any) {
    if (!request.signal.aborted) {
      const states: Record<number,string> = {400:"binding",401:"login",404:"no_scores",409:"binding_changed"};
      const code = e.data?.data?.code;
      failure.value = states[e.statusCode] || (["disabled","dataset_unavailable"].includes(code) ? code : "score_unavailable");
    }
  } finally {
    if (!request.signal.aborted) pending.value = false;
  }
}
function enter() {
  if (!active) {
    active = true;
    void load();
  }
}
function leave() {
  active = false;
  invalidate();
  controller?.abort();
  data.value = null;
}
onMounted(enter);
onActivated(enter);
onDeactivated(leave);
onBeforeUnmount(leave);
watch(
  generation,
  () => {
    if (active) void load();
  },
  { flush: "sync" },
);
const names = ["stamina", "handspeed", "burst", "accuracy", "rhythm", "complex"];
const axes = computed(() =>
  names.map((key, i) => ({
    key,
    label: t("rv2." + key),
    value: data.value?.experimental.dimensions[i] ?? null,
    prev: data.value?.sameSampleOriginal.dimensions[i] ?? null,
  })),
);
const fmt = (v: number) => v.toFixed(4);
const signed = (v: number) => (v > 0 ? "+" : "") + fmt(v);
function modeLabel(row: RandomRating["top20"][number]) {
  let label = t("rv2.play_" + row.mode);
  if (row.inverted) label = row.mode === "normal" ? t("rv2.inversion") : t("rv2.withInversion", { mode: label });
  if (!row.scrollSpeed || row.scrollSpeed === 1) return label;
  const speed = t("rv2.scrollSpeed", { speed: row.scrollSpeed });
  return row.mode === "normal" && !row.inverted ? speed : `${speed} · ${label}`;
}
</script>
<template>
  <ReworkGate :need="failure === 'binding' || failure === 'login' ? failure : null">
    <div class="rw-stack">
      <p>{{ t("rv2.description") }}</p>
      <button class="rw-btn generate" :disabled="pending" @click="load">{{ t("rv2.generate") }}</button>
      <ReworkState v-if="pending" kind="loading" />
      <ReworkState v-else-if="failure" kind="failed" :title="t('rv2.' + failure)" @retry="load" />
      <template v-else-if="data">
        <div class="summary">
          <div v-for="k in ['fullOriginal', 'sameSampleOriginal', 'experimental'] as const" :key="k">
            <span>{{ t("rv2." + k) }}</span
            ><strong>{{ fmt(data[k].rating) }}</strong
            ><small>{{ t("rv2.charts", { n: data[k].charts }) }}</small>
          </div>
        </div>
        <p>
          {{ t("rv2.sampleDelta") }} {{ signed(data.sameSampleOriginal.rating - data.fullOriginal.rating) }} ·
          {{ t("rv2.ratingDelta") }} {{ signed(data.experimental.rating - data.sameSampleOriginal.rating) }}
        </p>
        <p v-if="!data.versionMatches">{{ t("rv2.dataset_mismatch") }}</p>
        <p v-if="!data.modeCounts.small && !data.modeCounts.large">{{ t("rv2.noRandom") }}</p>
        <button v-if="data.top20.length" type="button" class="rw-btn rw-btn--primary generate" :disabled="rendering" :aria-busy="rendering" @click="renderImage">
          {{ t("rv2.generateB20") }}
        </button>
        <ReworkState v-if="imageStatus === 409" kind="failed" :title="t('rv2.refreshB20')" @retry="load" />
        <ReworkScoresImageResult v-else-if="imageUrl || rendering || imageError" :url="imageUrl" :loading="rendering"
          :error="imageError" :status="imageStatus" :alt="t('rv2.b20Image')" download="taiko-experimental-v2-b20.png" @retry="renderImage" />
        <ReworkPanel :title="t('rv2.dimensions')">
          <div class="dimensions">
            <div>
              <DsRadar
                :axes="axes"
                :size="245"
                :domain="[
                  0,
                  Math.max(16, ...axes.map((a) => Math.ceil(Math.max(a.value || 0, a.prev || 0)))),
                ]"
              />
              <p>{{ t("rv2.legend") }}</p>
            </div>
            <table>
              <thead>
                <tr>
                  <th>{{ t("rv2.dimension") }}</th>
                  <th>B</th>
                  <th>C</th>
                  <th>Δ</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="a in axes" :key="a.key">
                  <th>{{ a.label }}</th>
                  <td>{{ fmt(a.prev!) }}</td>
                  <td>{{ fmt(a.value!) }}</td>
                  <td>{{ signed(a.value! - a.prev!) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </ReworkPanel>
        <ReworkPanel title="Top 20">
          <p v-if="!data.top20.length">{{ t("rv2.noEligible") }}</p>
          <ol>
            <li v-for="r in data.top20" :key="r.songId + ':' + r.level">
              <NuxtLink
                class="rw-link"
                :to="localePath({ path: '/songs/' + r.songId, query: { difficulty: String(r.level) } })"
                >{{ r.title }} · {{ t("difficulty." + r.level) }}</NuxtLink
              >
              <p>
                {{ modeLabel(r) }} · RT {{ fmt(r.rating) }} · {{ t("rv2.mainConstant") }}
                {{ fmt(r.originalConstant) }} → {{ fmt(r.usedConstant) }}
              </p>
              <small
                >{{ r.score }} · {{ (r.accuracy * 100).toFixed(2) }}% · 良 {{ r.good }} / 可 {{ r.ok }} / 不可
                {{ r.bad }}</small
              >
            </li>
          </ol>
        </ReworkPanel>
        <ReworkPanel :title="t('rv2.quality')">
          <dl>
            <div v-for="(v, k) in data.modeCounts" :key="k">
              <dt>{{ t("rv2.count_" + k) }}</dt>
              <dd>{{ v }}</dd>
            </div>
            <div><dt>{{ t("rv2.inversion") }}</dt><dd>{{ data.inversionCount }}</dd></div>
          </dl>
          <h3>{{ t("rv2.excluded") }}</h3>
          <dl>
            <div v-for="(v, k) in data.exclusionCounts" :key="k">
              <dt>{{ t("rv2.ex_" + k) }}</dt>
              <dd>{{ v }}</dd>
            </div>
          </dl>
          <p v-if="data.evidenceLimited">{{ t("rv2.evidenceLimited") }}</p>
        </ReworkPanel>
      </template>
    </div>
  </ReworkGate>
</template>
<style scoped>
.generate {
  justify-self: start;
}
.summary,
.dimensions {
  display: grid;
  gap: var(--sp-3);
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 15em), 1fr));
}
.summary div {
  display: grid;
  gap: var(--sp-1);
  background: var(--bg-sunk);
  padding: var(--sp-4);
  border-radius: var(--r-ctl);
}
strong {
  font-size: var(--fs-30);
  color: var(--emph-num);
}
table {
  align-self: center;
  width: 100%;
  border-collapse: collapse;
}
td,
th {
  text-align: end;
  padding: var(--sp-1);
  border-bottom: 1px solid var(--line);
}
th:first-child {
  text-align: start;
}
li {
  padding: var(--sp-2) 0;
  overflow-wrap: anywhere;
}
li p {
  margin: var(--sp-1) 0;
}
dl div {
  display: flex;
  justify-content: space-between;
  gap: var(--sp-3);
}
dd,
td,
strong {
  font-variant-numeric: tabular-nums;
}
</style>
