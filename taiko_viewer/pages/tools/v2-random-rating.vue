<script setup lang="ts">
definePageMeta({ pageTitleKey: "rv2.title", navKey: "/tools/v2-random-rating", hidePageHeader: true });
const { t } = useI18n();
const { accountUser, fetchCurrentUser } = useAccountState();
await fetchCurrentUser();
useViewerSeo(() => ({
  title: t("rv2.title"),
  description: t("rv2.description"),
  path: "/tools/v2-random-rating",
}));
</script>
<template>
  <div class="rw-stack">
    <ReworkPageHeader :title="t('rv2.title')" />
    <ReworkGate :need="accountUser ? null : 'login'">
      <ReworkToolsV2RandomRating v-if="accountUser" :key="accountUser.id" />
    </ReworkGate>
  </div>
</template>
