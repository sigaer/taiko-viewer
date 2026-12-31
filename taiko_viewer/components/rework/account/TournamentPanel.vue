<script setup lang="ts">
defineProps<{ title: string; intro: string }>();
</script>

<template>
  <div class="tournament">
    <ReworkPageHeader :title="title">
      <template #lead><span class="tournament__medal"><ReworkIcon name="medal" /></span></template>
      <p class="tournament__intro">{{ intro }}</p>
    </ReworkPageHeader>
    <div class="tournament__panel">
      <slot />
    </div>
    <slot name="links" />
  </div>
</template>

<style scoped>
.tournament {
  display: grid;
  gap: var(--sp-5);
  max-width: 640px;
  margin-inline: auto;
  color: var(--ink);
  font: var(--fs-14) / var(--lh-body) var(--font-ui);
  overflow-wrap: anywhere;
}
.tournament__medal {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  color: var(--don-ink);
  background: var(--don-wash);
  border-radius: 50%;
}
.tournament__medal svg { width: 28px; height: 28px; }
.tournament__intro { margin: var(--sp-2) 0 0; color: var(--ink-2); }
.tournament__panel {
  display: grid;
  gap: var(--sp-5);
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
  padding: clamp(var(--sp-4), 4vw, var(--sp-6));
  border: 1px solid var(--line);
  border-radius: var(--r-panel);
  background: var(--surface);
}
</style>
