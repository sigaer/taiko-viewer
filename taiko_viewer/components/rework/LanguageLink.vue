<script setup lang="ts">
import { alternateLocale } from '~/utils/rework/navigation';

const { locale, t } = useI18n();
const switchLocalePath = useSwitchLocalePath();
const next = computed(() => alternateLocale(locale.value));
</script>

<template>
  <NuxtLink class="language-link" :to="switchLocalePath(next) || (next === 'ja' ? '/ja' : '/')"
    :lang="next" :hreflang="next" :aria-label="t('arcade.switchLanguage')">{{ next === 'ja' ? '日本語' : '中文' }}</NuxtLink>
</template>

<style scoped>
.language-link {
  display:inline-flex;
  align-items:center;
  justify-content:center;
  padding-inline:6px;
  min-width:44px;
  min-height:44px;
  box-sizing:border-box;
  font-size:var(--fs-14, 14px);
  font-weight:600;
  line-height:1.3;
  color:inherit;
  white-space:nowrap;
  text-decoration:none;
  border-radius:var(--r-ctl, 6px);
}
.language-link:hover { color:var(--viewer-link, currentColor); text-decoration:underline; }
.language-link:focus-visible { outline:2px solid currentColor; outline-offset:1px; }
</style>
