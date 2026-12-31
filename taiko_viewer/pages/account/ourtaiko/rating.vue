<script setup lang="ts">
definePageMeta({
  contentLayout: "reading", hidePageHeader: true, middleware: "account-auth",
  pageTitleKey: "rework.account.tournament.title", navKey: "/account/profile",
});
type Consent = { linked: boolean; enabled: boolean; revision: string };
const api = useViewerApiFetch();
const { accountUser } = useAccountState();
const { t } = useI18n();
const localePath = useLocalePath();
const copy = (key: string) => t(`rework.account.tournament.${key}`);
const consent = ref<Consent>();
const pending = ref(false);
const message = ref("");
const scope = useAuthFormScope(reset);

function reset() {
  consent.value = undefined;
  pending.value = false;
  message.value = "";
}

async function request(change = false) {
  const ticket = scope.capture();
  if (!scope.currentView(ticket) || pending.value || (change && !consent.value)) return;
  const previous = consent.value;
  pending.value = true;
  message.value = "";
  try {
    const result = await api<Consent>("/api/account/ourtaiko/rating-consent", change && previous
      ? { method: "POST", body: { enabled: !previous.enabled, revision: previous.revision }, retry: 0 }
      : { retry: 0 });
    if (!scope.current(ticket)) return;
    consent.value = result;
    if (change) message.value = result.enabled ? "granted" : "revoked";
  } catch {
    if (!scope.current(ticket)) return;
    consent.value = undefined;
    message.value = "failed";
  } finally {
    if (scope.current(ticket)) pending.value = false;
  }
}
onMounted(() => request());
onActivated(() => { if (!consent.value) void request(); });
watch(() => accountUser.value?.id, id => {
  reset();
  if (id) void request();
});
</script>

<template>
  <ReworkAccountTournamentPanel :title="copy('title')" :intro="copy('intro')">
    <div class="access">
      <strong>OurTaiko · Rating V2</strong>
      <span v-if="consent" class="rw-tag" :class="{ 'rw-tag--ok': consent.enabled }">
        <ReworkIcon v-if="consent.enabled" name="check" />
        {{ copy(consent.enabled ? "on" : "off") }}
      </span>
    </div>
    <dl class="terms">
      <template v-for="key in ['shared', 'scope', 'retention']" :key="key">
        <dt>{{ copy(key) }}</dt>
        <dd>{{ copy(key + 'Text') }}</dd>
      </template>
    </dl>
    <div class="actions" :aria-busy="pending">
      <p v-if="message === 'failed'" class="rw-alert" role="alert">{{ copy("failed") }}</p>
      <p v-else-if="message || pending" role="status">{{ copy(pending ? "loading" : message) }}</p>
      <button v-if="message === 'failed'" type="button" class="rw-btn" @click="request()">{{ copy("reload") }}</button>
      <NuxtLink v-if="consent && !consent.linked" class="rw-btn rw-btn--primary" :to="localePath('/account/ourtaiko/link')">
        <ReworkIcon name="link" />{{ copy("linkTitle") }}
      </NuxtLink>
      <button v-if="consent && (consent.linked || consent.enabled)" type="button" class="rw-btn"
        :class="consent.enabled ? 'rw-btn--danger' : 'rw-btn--primary'" :disabled="pending" @click="request(true)">
        {{ copy(consent.enabled ? "revoke" : "allow") }}
      </button>
    </div>
    <template #links>
      <NuxtLink class="rw-link" :to="localePath('/account/profile') + '#account-bindings'">{{ copy("bindings") }}</NuxtLink>
    </template>
  </ReworkAccountTournamentPanel>
</template>

<style scoped>
.access {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--sp-2);
  padding-bottom: var(--sp-4);
  border-bottom: 1px dashed var(--line-strong);
  font-family: var(--font-display);
  font-size: var(--fs-18);
}
.terms { margin: 0; }
.terms dt { font-weight: 700; }
.terms dd { margin: var(--sp-1) 0 0; color: var(--ink-2); }
.terms dd + dt { margin-top: var(--sp-4); }
.actions { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-3); }
.actions .rw-btn {
  white-space: normal;
  text-align: center;
  min-width: 0;
  padding-block: var(--sp-2);
  line-height: var(--lh-snug);
}
.actions p { margin: 0; }
</style>
