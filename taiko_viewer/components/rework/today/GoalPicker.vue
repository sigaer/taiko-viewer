<script setup lang="ts">
import { useRecommendationPortfolio } from '~/composables/useRecommendationPortfolio';
import { PORTFOLIO_MODULES, type PortfolioCard } from '~/types/recommendation-portfolio';
import type { PlayerGoal, PortfolioGoalChoice, PortfolioGoalPreview } from '~/types/player-goal';

const props = defineProps<{ profileId: string; activeGoalId: string | null; disabled?: boolean }>();
const emit = defineEmits<{ saved: [goal: PlayerGoal]; conflict: [] }>();
const { t } = useI18n();
const localePath = useLocalePath();
const api = useViewerApiFetch();
const { snapshot, state, load } = useRecommendationPortfolio();
const dialog = ref<HTMLDialogElement | null>(null);
const listHeading = ref<HTMLElement | null>(null);
const modeHeading = ref<HTMLElement | null>(null);
const card = ref<PortfolioCard | null>(null);
const preview = ref<PortfolioGoalPreview | null>(null);
const choice = ref<PortfolioGoalChoice | null>(null);
const busy = ref(false);
const error = ref('');
const saving = computed(() => busy.value && !!preview.value);
const conflictNotice = ref(false);
let request: AbortController | null = null;
let returnFocus: HTMLElement | null = null;
let previousCard: HTMLElement | null = null;
const expectedGoalId = ref<string | null>(null);

function clearSelection() {
  request?.abort(); request = null;
  busy.value = false; error.value = ''; card.value = null; choice.value = null; preview.value = null;
}
function close() {
  clearSelection();
  if (dialog.value?.open) { dialog.value.close(); returnFocus?.focus(); }
}
function open() {
  if (props.disabled || dialog.value?.open) return;
  clearSelection();
  conflictNotice.value = false; previousCard = null; expectedGoalId.value = props.activeGoalId;
  returnFocus = document.activeElement as HTMLElement;
  dialog.value?.showModal(); listHeading.value?.focus();
  if (!snapshot.value || snapshot.value.profileId !== props.profileId) void load(true);
}
function back() {
  clearSelection();
  nextTick(() => previousCard?.isConnected ? previousCard.focus() : listHeading.value?.focus());
}
function handleError(cause: unknown) {
  const err = cause as { statusCode?: number; status?: number };
  if ([404, 409].includes(Number(err.statusCode || err.status))) {
    close(); void load(true); conflictNotice.value = true; emit('conflict'); return;
  }
  error.value = t('home.goal.error');
}
async function pick(item: PortfolioCard) {
  const current = snapshot.value;
  if (!current || current.profileId !== props.profileId) return;
  clearSelection();
  previousCard = document.activeElement as HTMLElement;
  card.value = item; busy.value = true;
  nextTick(() => modeHeading.value?.focus());
  const attempt = new AbortController(); request = attempt;
  try {
    const key = { profileId: props.profileId, batchId: current.batchId, publicationId: current.sourcePublicationId, actionId: item.actionId };
    const result = await api<PortfolioGoalPreview>('/api/account/growth/portfolio-goal', { query: key, signal: attempt.signal, retry: 0, cache: 'no-store' });
    if (request !== attempt || snapshot.value !== current) return;
    if (result.profileId !== key.profileId || result.batchId !== key.batchId || result.actionId !== key.actionId || result.publicationId !== key.publicationId) {
      handleError({ status: 409 }); return;
    }
    preview.value = result;
  } catch (e) { if (request === attempt) handleError(e); }
  finally { if (request === attempt) { request = null; busy.value = false; } }
}
async function confirm() {
  const p = preview.value, selected = choice.value;
  if (!p || !selected || busy.value || props.disabled) return;
  const attempt = new AbortController(); request = attempt;
  busy.value = true; error.value = '';
  try {
    const result = await api<{ profileId: string; activeGoal: PlayerGoal }>('/api/account/growth/portfolio-goal', {
      method: 'POST', retry: 0, signal: attempt.signal, body: { profileId: p.profileId, batchId: p.batchId, actionId: p.actionId,
        publicationId: p.publicationId, scoreRevision: p.scoreRevision, expectedActiveGoalId: expectedGoalId.value, choice: selected }
    });
    if (request !== attempt || result.profileId !== props.profileId) return;
    close(); emit('saved', result.activeGoal);
  } catch (e) { if (request === attempt) handleError(e); }
  finally { if (request === attempt) { request = null; busy.value = false; } }
}
watch(snapshot, () => { clearSelection(); if (dialog.value?.open) nextTick(() => listHeading.value?.focus()); }, { flush: 'sync' });
watch(() => [props.profileId, props.activeGoalId], () => { close(); conflictNotice.value = false; }, { flush: 'sync' });
onDeactivated(close);
onBeforeUnmount(close);
defineExpose({ open, close });
</script>

<template>
  <p v-if="conflictNotice" role="status" class="rw-note">{{ t('home.goal.conflict') }}</p>
  <dialog ref="dialog" class="rw-dialog goal-dialog" aria-labelledby="goal-dialog-title" @cancel.prevent="!saving && close()">
    <div class="tgp">
      <template v-if="!card">
        <h2 id="goal-dialog-title" ref="listHeading" tabindex="-1" class="rw-dialog__title">{{ t('portfolio.manageGoal') }}</h2>
        <template v-if="state === 'ready' && snapshot?.profileId === profileId">
          <section v-for="module in PORTFOLIO_MODULES" :key="module" class="tgp-group">
            <h3>{{ t('portfolio.modules.' + module) }}</h3>
            <button v-for="item in snapshot.modules[module]" :key="item.actionId" type="button" class="tgp-option"
              :data-action-id="item.actionId" @click="pick(item)">
              <DsSongCell :song-id="item.songId" :title="item.title" :difficulty="item.course" :star="item.stars" :show-constant="false" cover-size="sm" />
              <span class="tgp-target">{{ item.goal }}</span>
            </button>
          </section>
        </template>
        <ReworkState v-else-if="state === 'loading' || state === 'idle'" kind="loading" compact :lines="2" />
        <ReworkState v-else :kind="state === 'waiting' || state === 'missing' ? 'empty' : 'failed'" compact
          :title="t('portfolio.states.' + state)" :retry-label="t('portfolio.retry')" @retry="load(true)">
          <button v-if="state === 'waiting' || state === 'missing'" type="button" class="rw-btn" @click="load(true)">{{ t('portfolio.retry') }}</button>
        </ReworkState>
        <div class="rw-dialog__actions">
          <NuxtLink class="rw-btn rw-btn--ghost" :to="localePath('/tools/recommend')" @click="close">{{ t('rework.home.pickMore') }}</NuxtLink>
          <button type="button" class="rw-btn" :disabled="saving" @click="close">{{ t('home.goal.cancel') }}</button>
        </div>
      </template>
      <template v-else>
        <h2 id="goal-dialog-title" ref="modeHeading" tabindex="-1" class="rw-dialog__title">{{ t(expectedGoalId ? 'home.goal.replaceConfirm' : 'home.goal.question') }}</h2>
        <DsSongCell :song-id="card.songId" :title="card.title" :difficulty="card.course" :star="card.stars" :show-constant="false" />
        <ReworkState v-if="busy && !preview" kind="loading" compact :lines="2" />
        <template v-if="preview">
          <fieldset v-if="preview.recommended" :disabled="busy" class="tgp-types">
            <legend>{{ t('portfolio.adoptGoal') }}</legend>
            <label class="rw-choice"><input v-model="choice" type="radio" name="goal-choice" value="recommended" />{{ card.goal }}</label>
            <small v-if="card.module === 'specialist'">{{ t('portfolio.practiceHint') }}</small>
          </fieldset>
          <fieldset v-if="preview.custom.length" :disabled="busy" class="tgp-types">
            <legend>{{ t('portfolio.customGoal') }}</legend>
            <label v-for="option in preview.custom" :key="option" class="rw-choice">
              <input v-model="choice" type="radio" name="goal-choice" :value="option" />{{ t('home.goal.types.' + option) }}
            </label>
          </fieldset>
          <p v-if="!preview.recommended && !preview.custom.length" role="status">{{ t('portfolio.noGoalOptions') }}</p>
        </template>
        <p v-if="error" class="goal-error" role="alert">{{ error }}</p>
        <div class="rw-dialog__actions">
          <button type="button" class="rw-btn rw-btn--ghost" :disabled="saving" @click="back">{{ t('portfolio.backToCharts') }}</button>
          <button type="button" class="rw-btn" :disabled="saving" @click="close">{{ t('home.goal.cancel') }}</button>
          <button type="button" class="rw-btn rw-btn--primary" :disabled="busy || !choice || disabled" @click="confirm">{{ t(busy && preview ? 'home.goal.saving' : 'home.goal.confirm') }}</button>
        </div>
      </template>
    </div>
  </dialog>
</template>

<style scoped>
.goal-dialog { max-block-size: min(85dvh, 48rem); overflow-y: auto; }
.tgp, .tgp-group, .tgp-types { display: grid; gap: var(--sp-2); }
.tgp { gap: var(--sp-3); }
.tgp-group h3, .tgp-types { margin: 0; }
.tgp-types { border: 0; padding: 0; }
.tgp-types legend { font-weight: 600; margin-bottom: var(--sp-1); }
.tgp-option { min-height: var(--hit); padding: var(--sp-2); text-align: start; font: inherit; color: var(--ink);
  background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-ctl); }
.tgp-target, .tgp small { display: block; font-size: var(--fs-14); color: var(--ink-2); }
.tgp-option:hover { background: var(--bg-sunk); }
.tgp-option:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
.goal-error { color: var(--danger); }
</style>
