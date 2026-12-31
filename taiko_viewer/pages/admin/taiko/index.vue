<script setup lang="ts">
const localePath = useLocalePath();

definePageMeta({
  middleware: "admin-auth"
});

await navigateTo(localePath("/admin/taiko/dashboard"), { replace: true });
</script>

<template>
  <div></div>
</template>
