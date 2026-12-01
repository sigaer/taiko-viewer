<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type { PortfolioCard } from '~/types/recommendation-portfolio';
import { RATINGS, REASONS, ATTEMPTS, type FeedbackState } from '~/types/recommendation-feedback';
const props = defineProps<{ batchId: string; card: PortfolioCard }>();
const emit = defineEmits<{ saved: [] }>();
const { t } = useI18n();
const api = useViewerApiFetch();
const path = '/api/account/recommendation/portfolio/' + props.batchId;
const rating = ref<FeedbackState['feedbackStatus']>('PENDING'),
  reasons = ref<FeedbackState['reasonCodes']>([]);
const attempt = ref<FeedbackState['attemptStatus']>('UNREPORTED'),
  completed = ref<boolean | null>(null);
const context = ref(''),
  revision = ref(0),
  busy = ref(true),
  message = ref('');
let lastRequest = '',
  requestKey = '';
function apply(row?: FeedbackState) {
  revision.value = row?.revision ?? 0;
  rating.value = row?.feedbackStatus ?? 'PENDING';
  reasons.value = row?.reasonCodes ?? [];
  attempt.value = row?.attemptStatus ?? 'UNREPORTED';
  completed.value = row?.trainingCompleted ?? null;
}
async function load() {
  busy.value = true;
  context.value = '';
  try {
    const data = await api<{ context: string; actions: (FeedbackState & { card: PortfolioCard })[] }>(
      path + '/feedback',
      { retry: 0 }
    );
    apply(data.actions.find((r) => r.card.actionId === props.card.actionId));
    context.value = data.context;
    message.value = '';
  } catch {
    message.value = 'failed';
  } finally {
    busy.value = false;
  }
}
async function save(kind: 'feedback' | 'attempt') {
  if (busy.value || !context.value) return;
  const fields =
    kind === 'feedback'
      ? {
          feedbackStatus: rating.value,
          reasonCodes: ['ADJUST', 'REJECT'].includes(rating.value) ? reasons.value : []
        }
      : {
          attemptStatus: attempt.value,
          trainingCompleted:
            attempt.value === 'TRIED' && props.card.module === 'specialist' ? completed.value : null
        };
  const body = { context: context.value, revision: revision.value, ...fields };
  const signature = JSON.stringify(body);
  if (lastRequest !== signature) {
    requestKey = crypto.randomUUID();
    lastRequest = signature;
  }
  busy.value = true;
  message.value = 'saving';
  try {
    const row = await api<FeedbackState>(path + '/actions/' + props.card.actionId + '/' + kind, {
      method: 'PUT',
      retry: 0,
      body: { ...body, idempotencyKey: requestKey }
    });
    revision.value = row.revision;
    if (kind === 'feedback') {
      rating.value = row.feedbackStatus;
      reasons.value = row.reasonCodes;
    } else {
      attempt.value = row.attemptStatus;
      completed.value = row.trainingCompleted;
    }
    lastRequest = '';
    message.value = 'saved';
    emit('saved');
  } catch (error) {
    if ((error as { status?: number }).status === 409) {
      await load();
      if (context.value) message.value = 'conflict';
    } else message.value = 'failed';
  } finally {
    busy.value = false;
  }
}
onMounted(load);
</script>
<template>
  <section class="feedback-form" :aria-label="t('feedback.title')">
    <fieldset v-if="context" :disabled="busy">
      <legend>{{ t('feedback.title') }}</legend>
      <label class="rw-field"
        ><span>{{ t('feedback.fit') }}</span>
        <select v-model="rating" class="rw-select">
          <option v-for="r in RATINGS" :key="r" :value="r">{{ t('feedback.' + r) }}</option>
        </select>
      </label>
      <fieldset v-if="rating === 'ADJUST' || rating === 'REJECT'" class="reasons">
        <legend>{{ t('feedback.reasons') }}</legend>
        <label v-for="r in REASONS" :key="r"
          ><input v-model="reasons" type="checkbox" :value="r" />{{ t('feedback.' + r) }}</label
        >
      </fieldset>
      <button type="button" class="rw-btn" @click="save('feedback')">{{ t('feedback.saveFeedback') }}</button>
    </fieldset>
    <fieldset v-if="context" :disabled="busy">
      <legend>{{ t('feedback.practice') }}</legend>
      <label class="rw-field"
        ><span>{{ t('feedback.attempt') }}</span>
        <select v-model="attempt" class="rw-select">
          <option v-for="a in ATTEMPTS" :key="a" :value="a">{{ t('feedback.' + a) }}</option>
        </select>
      </label>
      <label v-if="card.module === 'specialist' && attempt === 'TRIED'" class="rw-field"
        >{{ t('feedback.training') }}
        <select v-model="completed" class="rw-select">
          <option :value="null">{{ t('feedback.UNREPORTED') }}</option>
          <option :value="true">{{ t('feedback.done') }}</option>
          <option :value="false">{{ t('feedback.unfinished') }}</option>
        </select>
      </label>
      <button type="button" class="rw-btn" @click="save('attempt')">{{ t('feedback.saveAttempt') }}</button>
    </fieldset>
    <p role="status" aria-live="polite">
      {{ message ? t('feedback.' + message) : busy ? t('feedback.loading') : '' }}
    </p>
    <button v-if="!busy && !context" class="rw-btn" type="button" @click="load">
      {{ t('portfolio.retry') }}
    </button>
  </section>
</template>
<style scoped>
.feedback-form {
  display: grid;
  gap: var(--space-3, 12px);
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
}
.feedback-form fieldset {
  display: grid;
  align-content: start;
  min-width: 0;
  gap: 8px;
  border: 1px solid var(--line);
  padding: 12px;
}
.feedback-form legend {
  font-weight: 600;
}
.feedback-form .reasons {
  border: 0;
  padding: 0;
}
.feedback-form label,
.feedback-form button,
.feedback-form select {
  min-height: 44px;
}
.reasons label {
  display: flex;
  align-items: center;
  gap: 8px;
}
.feedback-form p {
  grid-column: 1/-1;
  margin: 0;
}
</style>
