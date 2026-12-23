import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { compileScript, compileStyle, parse } from "@vue/compiler-sfc";
import { build } from "esbuild";
import { chromium } from "playwright-core";

async function previewBundle() {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const css = ["* { box-sizing: border-box }"];
  const result = await build({
    stdin: {
      resolveDir: root,
      contents: `
        import * as Vue from "vue";
        import { createI18n, useI18n } from "vue-i18n";
        import Preview from "./components/rework/song/CoverPreview.vue";
        import DsCover from "./components/ds/Cover.vue";
        import ReworkIcon from "./components/rework/Icon.vue";
        import ForumMediaViewer from "./components/forum/ForumMediaViewer.vue";
        import zh from "./locales/zh.json";
        Object.assign(window, Vue, { useI18n });
        const id = Vue.ref(851);
        window.changeSong = value => id.value = value;
        const app = Vue.createApp(() => Vue.h(Preview, { key: id.value, songId: id.value, title: "Song" }));
        app.use(createI18n({ legacy: false, locale: "zh", messages: { zh } }));
        for (const [name, component] of Object.entries({ DsCover, ReworkIcon, ForumMediaViewer })) app.component(name, component);
        app.mount("#app");
      `
    },
    alias: { "~": root },
    bundle: true, write: false, format: "iife",
    define: { "import.meta.client": "true", "process.env.NODE_ENV": '"production"' },
    plugins: [{ name: "preview-sfc", setup(builder) {
      builder.onLoad({ filter: /\.vue$/ }, async ({ path }) => {
        const { descriptor } = parse(await readFile(path, "utf8"), { filename: path });
        const id = "data-v-" + path.split("/").pop().split(".")[0].toLowerCase();
        for (const style of descriptor.styles) {
          css.push(compileStyle({ id, filename: path, source: style.content, scoped: true }).code);
        }
        const { content } = compileScript(descriptor, { id, inlineTemplate: true, genDefaultAs: "component" });
        return { contents: content + `\ncomponent.__scopeId = "${id}"; export default component;`, loader: "ts" };
      });
    }}]
  });
  return { js: result.outputFiles[0].text, css: css.join("\n") };
}

test("song detail opens only the current cover, keeps a working thumbnail and restores focus", async () => {
  const bundle = await previewBundle();
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium", args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const requests = [];
    await page.route("https://static.sakura-bot.cn/cover/**", route => {
      const path = new URL(route.request().url()).pathname;
      requests.push(path);
      if (path.endsWith("/852.png") || path.includes("/853.")) return route.fulfill({ status: 404 });
      return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"/>' });
    });
    await page.setContent('<div id="app"></div>');
    await page.addStyleTag({ content: bundle.css });
    await page.addScriptTag({ content: bundle.js });
    const button = page.getByRole("button", { name: "查看封面大图" });
    const dialog = page.getByRole("dialog");
    await page.waitForSelector(".sd-cover:enabled");
    assert.ok(requests.every(path => path.includes("/thumb/")));
    await button.press("Enter");
    const full = dialog.locator('img[src$="/851.png"]');
    await full.waitFor();
    assert.ok((await full.boundingBox()).width > (await button.boundingBox()).width);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".sd-cover:focus");
    await page.setViewportSize({ width: 375, height: 667 });
    await button.click();
    await full.waitFor();
    const mobile = await full.boundingBox();
    assert.ok(mobile.width > 300 && mobile.x >= 0 && mobile.x + mobile.width <= 375);
    await dialog.getByRole("button", { name: "关闭图片查看器" }).click();
    await dialog.waitFor({ state: "hidden" });
    await page.evaluate(() => window.changeSong(852));
    await button.click();
    await page.waitForFunction(() => document.querySelector('figure img[src$="/852.png"]')?.complete);
    const fallback = await dialog.locator('img[src*="/852.webp"]').boundingBox();
    assert.ok(fallback.width > 300 && fallback.width <= 375);
    await page.mouse.click(100, 100);
    await dialog.waitFor({ state: "hidden" });
    await page.evaluate(() => window.changeSong(853));
    await page.waitForSelector(".ds-cover.is-missing");
    assert.ok(await button.isDisabled());
  } finally {
    await browser.close();
  }
});
