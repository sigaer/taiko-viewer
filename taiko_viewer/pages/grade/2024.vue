<script setup lang="ts">
import { buildPageDescription } from "~/utils/seo";
import { legacyGradePage } from "~/utils/gradeDojoLegacy";
import { localizedDanPage } from "~/utils/rework/danLocale";
import { danSongTitles } from "~/utils/rework/dan";

const { t, locale } = useI18n();
const pageMeta = computed(() => ({
  title: t("arcade.gradeTitle", { year: "2024" }),
  desc: buildPageDescription(t("arcade.gradeDesc", { year: "2024" }))
}));

definePageMeta({
  contentLayout: "wide",
  pageTitleKey: "rework.grade",
  pageDesc: "虹 2024",
  navKey: "/grade/2024",
  hidePageHeader: true,
  breadcrumbs: [{ labelKey: "rework.grade", to: "/grade/2025" }, { label: "虹 2024", to: "/grade/2024" }]
});

useViewerSeo(() => ({
  title: pageMeta.value.title,
  description: pageMeta.value.desc,
  path: "/grade/2024",
  keywords: [t("rework.grade"), pageMeta.value.title, "2024"]
}));

const page = computed(() => localizedDanPage(legacyGradePage("2024", locale.value), locale.value));
const { data: songLinks } = useDanSongLinks(() => "2024", () => danSongTitles(page.value));
</script>

<template>
  <div class="rw-stack">
    <ReworkPageHeader :title="t('rework.grade')" />
    <ReworkDanCourse :page="page" year="2024" base-path="/grade/2024" :links="songLinks" />
  </div>
</template>
