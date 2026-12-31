import { defineNuxtConfig } from "nuxt/config";
import { readFileSync } from "node:fs";
import type { ManifestOptions } from "vite-plugin-pwa";
import { cp, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import packageJson from "./package.json" with { type: "json" };
import { CANONICAL_BASE_URL, SITE_TITLE } from "./utils/seo";
import { fileURLToPath } from "node:url";
import { viewerPageRoutes } from "./scripts/viewer-page-routes";
import { dsSamplePages, dsSamplesEnabled } from "./ds-samples/routes";

const appVersion = process.env.npm_package_version || packageJson.version;
// Browser chrome and install metadata read the public CSS palette as well.
const paletteCss = readFileSync(new URL("./assets/css/tokens.css", import.meta.url), "utf8");
const themeColor = paletteCss.match(/--viewer-bg:\s*(#[\da-f]{6})/i)![1];
const backgroundColor = themeColor;
const manifestDescription = (locale: "zh" | "ja"): string =>
  JSON.parse(readFileSync(new URL(`./locales/${locale}.json`, import.meta.url), "utf8")).site.manifestDescription;
const pwaDescription = manifestDescription("zh");
const pwaManifest: Partial<ManifestOptions> = {
  id: "/",
  name: SITE_TITLE,
  short_name: "Taiko Viewer",
  description: pwaDescription,
  start_url: "/",
  scope: "/",
  display: "standalone",
  theme_color: themeColor,
  background_color: backgroundColor,
  lang: "zh-CN",
  icons: [
    {
      src: "/pwa-192x192.png",
      sizes: "192x192",
      type: "image/png",
      purpose: "any"
    },
    {
      src: "/pwa-512x512.png",
      sizes: "512x512",
      type: "image/png",
      purpose: "any"
    },
    {
      src: "/pwa-192x192-maskable.png",
      sizes: "192x192",
      type: "image/png",
      purpose: "maskable"
    },
    {
      src: "/pwa-512x512-maskable.png",
      sizes: "512x512",
      type: "image/png",
      purpose: "maskable"
    }
  ]
};
const baiduSiteVerification =
  process.env.NUXT_PUBLIC_BAIDU_SITE_VERIFICATION || "codeva-IokhumYAJv";
const googleAnalyticsId =
  process.env.NUXT_PUBLIC_GOOGLE_ANALYTICS_ID || process.env.NUXT_PUBLIC_GA_MEASUREMENT_ID || "";
const webVitalsSampleRate = Math.min(
  1,
  Math.max(0, Number(process.env.NUXT_PUBLIC_WEB_VITALS_SAMPLE_RATE || 0.2) || 0)
);
const buildStartedAt = Date.now();
const reportBuildStage = (stage: string) => {
  const memory = process.memoryUsage();
  console.info(`[viewer-build] ${stage} elapsed=${((Date.now() - buildStartedAt) / 1000).toFixed(1)}s rss=${Math.round(memory.rss / 1048576)}MiB heap=${Math.round(memory.heapUsed / 1048576)}MiB`);
};

export default defineNuxtConfig({
  ssr: true,
  components: true,
  i18n: {
    strategy: "prefix_except_default",
    defaultLocale: "zh",
    lazy: true,
    langDir: "locales",
    locales: [
      { code: "zh", language: "zh-CN", file: "zh.ts", name: "简体中文" },
      { code: "ja", language: "ja-JP", file: "ja.ts", name: "日本語" }
    ],
    detectBrowserLanguage: {
      useCookie: true,
      cookieKey: "viewer_locale",
      redirectOn: "root",
      alwaysRedirect: false
    },
    bundle: {
      optimizeTranslationDirective: false
    },
    baseUrl: CANONICAL_BASE_URL,
    vueI18n: "./i18n.config.ts"
  },
  app: {
    // A NuxtPage prop overrides per-page metadata, including keepalive: false.
    // The app default preserves caching while letting immersive pages opt out.
    keepalive: { exclude: ["PracticePlayerPage"] },
    head: {
      title: SITE_TITLE,
      meta: [
        { charset: "utf-8" },
        { name: "viewport", content: "width=device-width, initial-scale=1" },
        { name: "application-name", content: SITE_TITLE },
        { name: "description", content: pwaDescription },
        {
          name: "keywords",
          content: "Sakura Taiko Viewer, taiko viewer, taiko data viewer, songs, guides, forum"
        },
        ...(baiduSiteVerification
          ? [{ name: "baidu-site-verification", content: baiduSiteVerification }]
          : []),
        { name: "theme-color", content: themeColor },
        { name: "mobile-web-app-capable", content: "yes" },
        { name: "apple-mobile-web-app-capable", content: "yes" },
        { name: "apple-mobile-web-app-status-bar-style", content: "default" },
        { name: "apple-mobile-web-app-title", content: SITE_TITLE }
      ],
      link: [
        { rel: "icon", type: "image/png", href: "/icon.png" },
        { rel: "icon", type: "image/png", sizes: "16x16", href: "/favicon-16x16.png" },
        { rel: "icon", type: "image/png", sizes: "32x32", href: "/favicon-32x32.png" },
        { rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png" }
      ]
    }
  },
  hooks: {
    // The two install links share one app ID, scope and icon set.
    "nitro:build:public-assets": async (nitro) => {
      const ja = { ...pwaManifest, lang: "ja-JP", description: manifestDescription("ja"), start_url: "/ja" };
      await writeFile(resolve(nitro.options.output.publicDir, "manifest.ja.webmanifest"), JSON.stringify(ja));
    },
    // Design-system sample pages (docs/design-system/viewer-ds.md): only in `nuxt dev` or with TAIKO_DS_SAMPLES=1.
    "pages:extend"(pages) {
      if (dsSamplesEnabled()) pages.push(...dsSamplePages(fileURLToPath(new URL(".", import.meta.url))));
    }
  },
  css: ["~/assets/css/main.css", "~/assets/css/ds/firefox-android.css"],
  modules: ["@nuxtjs/i18n", "@element-plus/nuxt", "@vite-pwa/nuxt"],
  pwa: {
    registerType: "autoUpdate",
    manifestFilename: "manifest.webmanifest",
    includeAssets: [
      "icon.png",
      "favicon-16x16.png",
      "favicon-32x32.png",
      "apple-touch-icon.png",
      "pwa-192x192.png",
      "pwa-512x512.png",
      "pwa-192x192-maskable.png",
      "pwa-512x512-maskable.png"
    ],
    manifest: pwaManifest,
    workbox: {
      cleanupOutdatedCaches: true,
      manifestTransforms: [],
      globIgnores: ["**/*_payload.json", "**/*.html"],
      navigateFallbackDenylist: [/./]
    },
    devOptions: {
      enabled: false
    }
  },
  runtimeConfig: {
    oidcEnabled: false,
    oidcProvidersJson: "[]",
    annualStartupMode: "normal",
    myTaikoReadModelMode: "legacy",
    myTaikoReadModelAllowlistPath: "",
    developerApiV1: process.env.TAIKO_DEVELOPER_API_V1_ENABLED === "1",
    developerGlobalScoresRead: false,
    developerApiClientAllowlistPath: "",
    developerApiTrustedProxyAddresses: "",
    developerApiAnonymousDailyLimit: 300,
    developerApiClientDailyLimit: 5000,
    annualShareSecret: process.env.TAIKO_ANNUAL_SHARE_SECRET || "",
    annualRenderSecret: process.env.TAIKO_ANNUAL_RENDER_SECRET || "",
    annualChromiumPath: process.env.TAIKO_ANNUAL_CHROMIUM_PATH || "/usr/bin/chromium",
    annualInternalBaseUrl: process.env.TAIKO_ANNUAL_INTERNAL_BASE_URL || "http://127.0.0.1:3100",
    annualPublicBaseUrl: process.env.TAIKO_ANNUAL_PUBLIC_BASE_URL || "https://viewer.sakura-bot.cn",
    taikoApiBase: "",
    taikoAdminApiBase: "",
    viewerAccessLogPath:
      process.env.VIEWER_ACCESS_LOG_PATH || "/www/wwwlogs/viewer.sakura-bot.cn.log",
    viewerPageRoutePatterns: [...viewerPageRoutes(fileURLToPath(new URL('./pages', import.meta.url))), '^/practice-player/(?:index\\.html)?$'],
    taikoOpenResourceDir: process.env.TAIKO_OPEN_RESOURCE_DIR || "",
    taikoOpenAnonymousDailyLimit:
      process.env.TAIKO_OPEN_ANONYMOUS_DAILY_LIMIT || "",
    taikoOpenDailyLimit: process.env.TAIKO_OPEN_DAILY_LIMIT || "",
    taikoOpenDeveloperDailyLimit: process.env.TAIKO_OPEN_DEVELOPER_DAILY_LIMIT || "",
    syncTargetsJson: process.env.TAIKO_SYNC_TARGETS_JSON || "",
    localSyncReceiverBaseUrl: process.env.TAIKO_LOCAL_SYNC_RECEIVER_BASE_URL || "",
    smtpHost: process.env.SMTP_HOST || "",
    smtpPort: process.env.SMTP_PORT || "",
    smtpUser: process.env.SMTP_USER || "",
    smtpPass: process.env.SMTP_PASS || "",
    smtpFrom: process.env.SMTP_FROM || "",
    developerReviewInbox: process.env.TAIKO_DEVELOPER_REVIEW_INBOX || "",
    supportInbox: process.env.TAIKO_SUPPORT_INBOX || "",
    wahlapCookie: process.env.TAIKO_WAHLAP_COOKIE || "",
    botServiceToken: process.env.TAIKO_BOT_SERVICE_TOKEN || "",
    manualClaimSecret:
      process.env.TAIKO_MANUAL_CLAIM_SECRET || process.env.TAIKO_BOT_SERVICE_TOKEN || "",
    ossEndpoint: process.env.OSS_ENDPOINT || "",
    ossRegion: process.env.OSS_REGION || "",
    ossBucket: process.env.OSS_BUCKET || "",
    ossAccessKeyId: process.env.OSS_ACCESS_KEY_ID || "",
    ossAccessKeySecret: process.env.OSS_ACCESS_KEY_SECRET || "",
    ossPublicBaseUrl: process.env.OSS_PUBLIC_BASE_URL || "",
    ossAvatarPrefix: process.env.OSS_AVATAR_PREFIX || "",
    esaRegion: process.env.ESA_REGION || "cn-hangzhou",
    esaSiteId: process.env.ESA_SITE_ID || "",
    esaSiteName: process.env.ESA_SITE_NAME || "sakura-bot.cn",
    // Credentials and proxy settings are resolved by the server at runtime.
    bilibiliSessData: "",
    bilibiliSessDataFile: "",
    bilibiliLoginMid: "",
    bilibiliCookie: "",
    bilibiliHttpProxy: "",
    public: {
      myTaikoReadModelMode: "legacy",
      developerApiV1: process.env.TAIKO_DEVELOPER_API_V1_ENABLED === "1",
      appVersion,
      apiBase: "https://static.sakura-bot.cn",
      guideApiBase: "https://viewer.sakura-bot.cn/taiko-api/guide",
      baiduSiteVerification,
      googleAnalyticsId,
      webVitalsSampleRate
    }
  },
  nitro: {
    // Keep build warnings/errors; skip the final report that rereads/gzips every server file.
    logLevel: 1,
    hooks: {
      'rollup:before': (nitro, config) => {
        const phase = nitro.options.preset;
        reportBuildStage(`${phase}:rollup-start`);
        config.plugins = [config.plugins, {
          name: 'viewer-build-progress',
          buildEnd: () => reportBuildStage(`${phase}:modules-ready`),
          renderStart: () => reportBuildStage(`${phase}:render-start`),
          writeBundle: () => reportBuildStage(`${phase}:files-written`)
        }];
      },
      compiled: async (nitro) => {
        reportBuildStage(`${nitro.options.preset}:compiled`);
        await cp(fileURLToPath(new URL('./.tja-runtime', import.meta.url)), resolve(nitro.options.output.serverDir, 'tja-runtime'), { recursive: true });
        reportBuildStage(`${nitro.options.preset}:runtime-copied`);
      }
    },
    routeRules: {
      // Root images keep their names between releases: a day of cache, then revalidate by ETag.
      ...Object.fromEntries(
        ["/icons/**", "/hero.png", "/logo.png", "/icon.png", "/apple-touch-icon.png", "/favicon-16x16.png", "/favicon-32x32.png",
          "/pwa-192x192.png", "/pwa-512x512.png", "/pwa-192x192-maskable.png", "/pwa-512x512-maskable.png"]
          .map((path) => [path, { headers: { "cache-control": "public, max-age=86400, stale-while-revalidate=604800" } }])
      ),
      "/manifest.ja.webmanifest": {
        headers: { "content-type": "application/manifest+json", "cache-control": "public, max-age=0, must-revalidate" }
      },
      "/ourtaikoview-manifest.json": {
        redirect: "/practice-player/release.json"
      },
      "/practice-player/**": {
        headers: { "cache-control": "no-cache" }
      },
      "/userscripts/**": {
        headers: { "cache-control": "no-cache" }
      },
      "/": { prerender: false },
      "/ja": { prerender: false },
      "/ja/**": { prerender: false },
      "/guide": { prerender: false },
      "/guide/**": { prerender: false },
      "/songs/**": { prerender: false },
      "/forum/**": { prerender: false },
      "/account/**": { prerender: false },
      "/account/ourtaiko/**": { prerender: false, headers: { "cache-control": "private, no-store", "x-frame-options": "DENY" } },
      "/ja/account/ourtaiko/**": { prerender: false, headers: { "cache-control": "private, no-store", "x-frame-options": "DENY" } },
      "/api/partner/**": { prerender: false, headers: { "cache-control": "no-store" } },
      "/support": { prerender: false },
      "/grade/2025": { prerender: false, redirect: "/grade/2025/%E4%BA%94%E7%B4%9A" },
      "/grade/2025/**": { prerender: false },
      "/titles": { prerender: false },
      "/sitemap.xml": { prerender: false },
      "/robots.txt": { prerender: false },
      "/api/data/**": { prerender: false },
      "/api/content/**": { prerender: false },
      "/api/account/**": { prerender: false },
      "/oidc/**": { prerender: false, headers: { "cache-control": "no-store" } },
      "/api/annual/**": { prerender: false },
      "/api/internal/**": { prerender: false },
      "/api/admin/**": { prerender: false },
      "/api/developer/**": { prerender: false },
      "/api/taiko/**": { prerender: false },
      "/api/forum/**": { prerender: false },
      "/api/support/**": { prerender: false },
      "/api/bilibili/**": { prerender: false },
      "/admin/**": { prerender: false }
    },
    prerender: {
      crawlLinks: false,
      failOnError: false,
      // Grade pages link songs from the active catalog, which a build cannot reach: render them at request time.
      routes: ["/settings", "/about", "/ja", "/ja/settings", "/ja/about"]
    }
  },
  elementPlus: {
    importStyle: "css"
  }
});
