<script setup lang="ts">
import { ref, onDeactivated } from 'vue';
import type { PortfolioCard } from '~/types/recommendation-portfolio';
import type { FeedbackState } from '~/types/recommendation-feedback';
import type { researchReview } from '~/server/services/recommendation-feedback/review';
import type { Outcome } from '~/server/services/recommendation-feedback/outcome';
const { t } = useI18n(),
  api = useViewerApiFetch();
const path = '/api/account/recommendation/portfolio/';
const batches = ref<{ batchId: string; date: string }[]>([]);
const batch = ref(''),
  open = ref(false),
  busy = ref(false),
  failed = ref(false),
  editing = ref('');
const actions = ref<(FeedbackState & { card: PortfolioCard; outcome: Outcome })[]>([]);
type Research = ReturnType<typeof researchReview>;
const research = ref<Research | null>(null);
let generation = 0;
function reset() {
  generation++;
  open.value = false;
  batches.value = [];
  batch.value = '';
  actions.value = [];
  research.value = null;
  editing.value = '';
}
onDeactivated(reset);
async function read(list = false) {
  const current = ++generation;
  open.value = true;
  busy.value = true;
  failed.value = false;
  editing.value = '';
  actions.value = [];
  research.value = null;
  try {
    if (list) {
      const result = await api<typeof batches.value>(path + 'history', { retry: 0 });
      if (current !== generation) return;
      batches.value = result;
      batch.value = result[0]?.batchId ?? '';
    }
    if (batch.value) {
      const review = await api<{ actions: typeof actions.value; research: Research }>(
        path + batch.value + '/review',
        { retry: 0 }
      );
      if (current !== generation) return;
      actions.value = review.actions;
      research.value = review.research;
    }
  } catch {
    if (current === generation) failed.value = true;
  } finally {
    if (current === generation) busy.value = false;
  }
}
function download() {
  if (!research.value) return;
  const href = URL.createObjectURL(
    new Blob([JSON.stringify(research.value, null, 2)], { type: 'application/json' })
  );
  const link = document.createElement('a');
  link.href = href;
  link.download = 'RecommendationFeedbackReview-v1.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
</script>
<template>
  <section class="rw-stack">
    <button type="button" class="rw-btn" :aria-expanded="open" @click="open ? reset() : read(true)">
      {{ t('feedback.history') }}
    </button>
    <template v-if="open">
      <label v-if="batches.length" class="rw-field"
        >{{ t('feedback.batch') }}
        <select v-model="batch" class="rw-select" @change="read()">
          <option v-for="item in batches" :key="item.batchId" :value="item.batchId">
            {{ item.date.slice(0, 10) }} · {{ item.batchId.slice(0, 8) }}
          </option>
        </select>
      </label>
      <p v-if="busy" role="status">{{ t('feedback.loading') }}</p>
      <button v-else-if="failed" class="rw-btn" @click="read(true)">
        {{ t('feedback.failed') }} · {{ t('portfolio.retry') }}
      </button>
      <p v-else-if="!actions.length">{{ t('feedback.empty') }}</p>
      <template v-else>
        <article v-for="item in actions" :key="item.card.actionId" class="rw-stack">
          <h3>{{ item.card.title }} · {{ item.card.difficulty }}</h3>
          <p>{{ item.card.goal }}</p>
          <p>{{ t('feedback.' + item.feedbackStatus) }} · {{ t('feedback.' + item.attemptStatus) }}</p>
          <p>
            {{ t('feedback.' + item.outcome.status) }}
            <time v-if="item.outcome.observedAt">{{ item.outcome.observedAt.slice(0, 10) }}</time>
          </p>
          <dl v-if="Object.keys(item.outcome.facts).length">
            <template v-for="(value, key) in item.outcome.facts" :key="key">
              <template v-if="key === 'axes'"
                ><dt>{{ t('feedback.axes') }}</dt>
                <dd v-for="(delta, axis) in item.outcome.facts.axes" :key="axis">
                  {{ t('portfolio.axes.' + axis) }} {{ delta.toFixed(2) }}
                </dd></template
              >
              <template v-else
                ><dt>{{ t('feedback.' + key) }}</dt>
                <dd>
                  {{
                    typeof value === 'boolean'
                      ? t('feedback.' + (value ? 'yes' : 'no'))
                      : key === 'dimension'
                        ? t('portfolio.axes.' + value)
                        : ['beforeCrown', 'crown'].includes(key)
                          ? t('feedback.crowns.' + value)
                          : typeof value === 'number'
                            ? value.toLocaleString()
                            : value
                  }}
                </dd></template
              >
            </template>
          </dl>
          <button
            type="button"
            class="rw-btn"
            :aria-expanded="editing === item.card.actionId"
            @click="editing = editing === item.card.actionId ? '' : item.card.actionId"
          >
            {{ t('feedback.edit') }}
          </button>
          <RecommendationFeedbackForm
            v-if="editing === item.card.actionId"
            :batch-id="batch"
            :card="item.card"
            @saved="read()"
          />
        </article>
        <section v-if="research" class="rw-stack">
          <h3>{{ t('feedback.statistics') }}</h3>
          <table>
            <thead>
              <tr>
                <th scope="col">{{ t('feedback.module') }}</th>
                <th scope="col">{{ t('feedback.acceptance') }}</th>
                <th scope="col">{{ t('feedback.observations') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="group in research.modules" :key="group.module">
                <th scope="row">{{ t('portfolio.modules.' + group.module) }}</th>
                <td>
                  {{ group.reviewed ? Math.round(100 * group.reviewedAcceptanceRate.value!) + '%' : '—' }} ({{
                    group.reviewed
                  }})
                </td>
                <td>{{ group.validObservations }} / {{ group.sample }}</td>
              </tr>
            </tbody>
          </table>
        </section>
        <button type="button" class="rw-btn" @click="download">{{ t('feedback.export') }}</button>
      </template>
    </template>
  </section>
</template>
