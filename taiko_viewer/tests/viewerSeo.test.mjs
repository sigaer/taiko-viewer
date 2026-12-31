import assert from "node:assert/strict";
import test from "node:test";
import { createI18n } from "vue-i18n";
import ja from "../locales/ja.json" with { type: "json" };
import zh from "../locales/zh.json" with { type: "json" };
import { formatViewerTitle, SITE_TITLE } from "../utils/seo.ts";

test("home titles keep both sides of the separator through Vue I18n", () => {
  for (const locale of ["zh", "ja"]) {
    const { t } = createI18n({ legacy: false, locale, messages: { zh, ja } }).global;
    const title = formatViewerTitle(t("site.homeTagline"), { isHome: true });
    assert.ok(title.startsWith(`${SITE_TITLE} - `));
    assert.match(title, /Taiko Wiki \| Taiko no Tatsujin \/ .+/);
  }
});

test("inner pages and empty titles keep the short site name", () => {
  assert.equal(formatViewerTitle("实装歌曲"), `${SITE_TITLE} · 实装歌曲`);
  assert.equal(formatViewerTitle(SITE_TITLE), SITE_TITLE);
  assert.equal(formatViewerTitle(""), SITE_TITLE);
});
