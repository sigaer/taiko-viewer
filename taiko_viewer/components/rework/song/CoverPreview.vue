<script setup lang="ts">
import { buildSongCoverOriginalUrl } from "~/utils/songCover";

const props = defineProps<{ songId: number; title: string }>();
const { t } = useI18n();
const trigger = ref<HTMLButtonElement | null>(null);
const thumb = ref("");
const visible = ref(false);
const originalLoaded = ref(false);
const original = computed(() => buildSongCoverOriginalUrl(props.songId));
const label = computed(() => t("rework.songDetail.previewCover"));

function open() {
  originalLoaded.value = false;
  visible.value = true;
}
</script>

<template>
  <button
    ref="trigger"
    type="button"
    class="sd-cover"
    :disabled="!thumb"
    :aria-label="label"
    :title="thumb ? label : undefined"
    aria-haspopup="dialog"
    @click="open"
  >
    <DsCover :song-id="songId" size="fill" priority @loaded="thumb = $event" />
    <ReworkIcon v-if="thumb" class="cover-zoom" name="search" />
  </button>
  <ForumMediaViewer
    v-model:visible="visible"
    :index="0"
    :items="[{ url: original, alt: title }]"
    :trigger="trigger"
    :label="label"
    :close-label="t('rework.forum.thread.closeImageViewer')"
  >
    <template #image="{ image }">
      <!-- Keep the loaded cover visible while the original loads, including on failure. -->
      <img v-if="!originalLoaded" class="cover-large" :src="thumb" :alt="image.alt" />
      <img v-show="originalLoaded" class="cover-large" :src="image.url" :alt="image.alt" @load="originalLoaded = true" />
    </template>
  </ForumMediaViewer>
</template>

<style scoped>
.sd-cover {
  position: relative;
  display: block;
  width: 148px;
  padding: 0;
  border: 0;
  border-radius: var(--r-panel);
  background: transparent;
}
.sd-cover:enabled {
  cursor: zoom-in;
}
.sd-cover :deep(.ds-cover) {
  border-radius: inherit;
}
.cover-zoom {
  position: absolute;
  right: 6px;
  bottom: 6px;
  width: 26px;
  height: 26px;
  padding: 5px;
  border-radius: 50%;
  color: var(--viewer-media-text);
  background: var(--viewer-media-overlay);
}
.cover-large {
  display: block;
  width: min(100%, 800px, calc(100dvh - 100px));
  aspect-ratio: 1;
  object-fit: contain;
  border-radius: var(--r-ctl);
  touch-action: pinch-zoom;
}
@media (max-width: 767px) {
  .sd-cover {
    width: 96px;
  }
}
</style>
