<script setup lang="ts">
import { computed } from "vue";
import { buildPageDescription } from "~/utils/seo";
import { localizedDanPage } from "~/utils/rework/danLocale";
import { danSongTitles, type GradeGroup, type GradePage } from "~/utils/rework/dan";
import gradeDojoData from "~/assets/data/grade_dojo_nijiiro_2026.json";

const { t, locale } = useI18n();
const pageMeta = computed(() => ({
  title: t("arcade.gradeTitle", { year: "2026" }),
  desc: buildPageDescription(t("arcade.gradeDesc", { year: "2026" }))
}));

definePageMeta({
  contentLayout: "wide",
  pageTitleKey: "rework.grade",
  pageDesc: "虹 2026",
  navKey: "/grade/2026",
  hidePageHeader: true,
  breadcrumbs: [{ labelKey: "rework.grade", to: "/grade/2026" }, { label: "虹 2026", to: "/grade/2026" }]
});

const route = useRoute();

const gradeGroups: readonly GradeGroup[] = [
  { key: "kyu", items: ["五級", "四級", "三級", "二級", "一級"] },
  { key: "dan", items: ["初段", "二段", "三段", "四段", "五段", "六段", "七段", "八段", "九段", "十段"] },
  { key: "jin", items: ["玄人", "名人", "超人", "達人"] }
];

const pages = gradeDojoData.grades as GradePage[];
const defaultGrade = "五級";
// Each grade is its own (kept-alive) page instance: it follows only the grade it was opened with.
const routeGrade = String(route.params.grade || "");

const selectedSlug = computed(() => {
  return pages.some((page) => page.slug === routeGrade) ? routeGrade : defaultGrade;
});

const selectedPage = computed(() => {
  return localizedDanPage(pages.find((page) => page.slug === selectedSlug.value) ?? pages[0], locale.value);
});

const { data: songLinks } = useDanSongLinks(
  () => `2026-${selectedSlug.value}`,
  () => danSongTitles(selectedPage.value)
);

useViewerSeo(() => ({
  title: selectedPage.value ? `${selectedPage.value.displayTitle} - ${pageMeta.value.title}` : pageMeta.value.title,
  description: selectedPage.value
    ? buildPageDescription(t("arcade.gradeLevelDesc", { grade: selectedPage.value.displayTitle }))
    : pageMeta.value.desc,
  path: `/grade/2026/${selectedSlug.value}`,
  keywords: [t("rework.grade"), pageMeta.value.title, selectedPage.value?.displayTitle || "2026"]
}));
</script>

<template>
  <div class="rw-stack">
    <ReworkPageHeader :title="t('rework.grade')" />
    <ReworkDanCourse
      :page="selectedPage"
      year="2026"
      :groups="gradeGroups"
      base-path="/grade/2026"
      :links="songLinks"
      :overview="{ href: '/optimized/nijiiro-2026-full.webp' }"
    />
  </div>
</template>
