<script setup lang="ts">
definePageMeta({
  contentLayout: "reading", hidePageHeader: true, middleware: "account-auth",
  pageTitleKey: "rework.account.tournament.linkTitle", navKey: "/account/profile",
});
const { t } = useI18n();
const localePath = useLocalePath();
const copy = (key: string) => t(`rework.account.tournament.${key}`);
</script>

<template>
  <ReworkAccountTournamentPanel :title="copy('linkTitle')" :intro="copy('linkIntro')">
    <ReworkAccountOidcOptions purpose="link" only="ourtaiko" :redirect="localePath('/account/ourtaiko/rating')">
      <template #unavailable><p class="rw-alert" role="alert">{{ copy("unavailable") }}</p></template>
    </ReworkAccountOidcOptions>
    <template #links>
      <NuxtLink class="rw-link" :to="localePath('/account/ourtaiko/rating')">{{ copy("manage") }}</NuxtLink>
    </template>
  </ReworkAccountTournamentPanel>
</template>
