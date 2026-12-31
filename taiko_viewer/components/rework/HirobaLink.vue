<script setup lang="ts">
const { t } = useI18n();
const localePath = useLocalePath();
</script>

<template>
  <NuxtLink class="hiroba-link" :to="localePath('/docs/hiroba-import')">
    <span class="beats" aria-hidden="true"></span>
    <span>{{ t('arcade.import') }}</span>
    <ReworkIcon name="forward" />
  </NuxtLink>
</template>

<style scoped>
.hiroba-link {
  display:inline-flex;
  align-items:center;
  justify-self:start;
  align-self:flex-start;
  gap:var(--sp-2);
  min-height:var(--hit);
  max-width:100%;
  font-size:var(--fs-16);
  font-weight:700;
  line-height:var(--lh-snug);
  text-decoration:none;
  color:var(--link);
  overflow-wrap:anywhere;
}
.hiroba-link:hover { text-decoration:underline; text-underline-offset:4px; }
.hiroba-link:focus-visible { outline:2px solid var(--selected-line); outline-offset:3px; border-radius:var(--r-sm); }
.hiroba-link svg { flex:none; width:18px; height:18px; }
.beats { width:12px; height:12px; flex:none; border-radius:50%; background:var(--don); box-shadow:15px 0 var(--ka); margin-right:16px; }
</style>
