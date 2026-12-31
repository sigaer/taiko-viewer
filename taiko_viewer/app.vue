<script setup lang="ts">
const { locale } = useI18n();
useHead(() => ({
  link: [{ rel: "manifest", href: locale.value === "ja" ? "/manifest.ja.webmanifest" : "/manifest.webmanifest" }]
}));
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
