<script setup lang="ts">
import { buildPageDescription } from "~/utils/seo";
import { legacyGradePage } from "~/utils/gradeDojoLegacy";
import { localizedDanPage } from "~/utils/rework/danLocale";
import { danSongTitles } from "~/utils/rework/dan";

const { t, locale } = useI18n();
const pageMeta = computed(() => ({
  title: t("arcade.gradeTitle", { year: "2023" }),
  desc: buildPageDescription(t("arcade.gradeDesc", { year: "2023" }))
}));

definePageMeta({
  contentLayout: "wide",
  pageTitleKey: "rework.grade",
  pageDesc: "虹 2023",
  navKey: "/grade/2023",
  hidePageHeader: true,
  breadcrumbs: [{ labelKey: "rework.grade", to: "/grade/2025" }, { label: "虹 2023", to: "/grade/2023" }]
});

useViewerSeo(() => ({
  title: pageMeta.value.title,
  description: pageMeta.value.desc,
  path: "/grade/2023",
  keywords: [t("rework.grade"), pageMeta.value.title, "2023"]
}));

const page = computed(() => localizedDanPage(legacyGradePage("2023", locale.value), locale.value));
const { data: songLinks } = useDanSongLinks(() => "2023", () => danSongTitles(page.value));
</script>

<template>
  <div class="rw-stack">
    <ReworkPageHeader :title="t('rework.grade')" />
    <ReworkDanCourse :page="page" year="2023" base-path="/grade/2023" :links="songLinks" />
  </div>
</template>
