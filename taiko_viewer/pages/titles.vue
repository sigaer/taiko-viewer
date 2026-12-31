<script setup lang="ts">
import { computed } from "vue";
import type { TitleCatalogItem } from "~/types/content";
import { buildPageDescription } from "~/utils/seo";

const route = useRoute();
const router = useRouter();
const { region } = useViewerRegion();
const catalog = computed(() => route.query.catalog === "cn" || route.query.catalog === "hiroba"
  ? route.query.catalog : region.value === "cn" ? "cn" : "hiroba");
const { data: titleTableData, pending, error, refresh } = await useTitlesContent(catalog);

const titles = computed<TitleCatalogItem[]>(() => titleTableData.value?.titles || []);
const { t } = useI18n();

definePageMeta({
  contentLayout: "wide",
  pageTitleKey: "page.titles.title",
  pageDescKey: "page.titles.desc",
  navKey: "/titles",
  hidePageHeader: true,
  breadcrumbs: [{ labelKey: "nav.titles", to: "/titles" }]
});

useViewerSeo(() => ({
  title: t("page.titles.title"),
  description: buildPageDescription(t("page.titles.desc")),
  path: "/titles",
  keywords: [t("page.titles.title"), t("page.titles.keyword")],
  breadcrumbs: [
    { name: t("nav.home"), path: "/" },
    { name: t("nav.titles"), path: "/titles" }
  ]
}));
</script>

<template>
  <div class="rw-stack">
    <ReworkPageHeader :title="t('rework.titles')">
      <template #actions>
        <div class="rw-seg" role="group" :aria-label="t('arcade.titles.label')">
          <button v-for="option in ['cn', 'hiroba']" :key="option" type="button" :aria-pressed="option === catalog"
            @click="router.replace({ query: { ...route.query, catalog: option } })">{{ t('arcade.titles.' + option) }}</button>
        </div>
      </template>
    </ReworkPageHeader>
    <p v-if="catalog === 'hiroba'" class="rw-note">{{ t('arcade.titles.reference') }}</p>
    <ReworkTitlesList :key="catalog" :titles="titles" :pending="pending" :failed="Boolean(error)" @retry="refresh()" />
  </div>
</template>
