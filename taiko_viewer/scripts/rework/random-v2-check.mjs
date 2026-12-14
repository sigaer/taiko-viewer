/** Runs inside shell-sql's disposable SQL/Publication environment. Only the catalog and experiment are real. */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, copyFile, writeFile, open, realpath, readFile, rename, symlink } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { chromium, webkit, devices } from "playwright-core";
import { CREATE_FORUM_TABLES, FORUM_SCHEMA_MIGRATIONS } from "../../server/utils/forum-schema-definition.ts";
import { ACCOUNT_TITLE_TABLE_SQL } from "../../server/services/account-titles/schema.ts";

const web = fileURLToPath(new URL("../../", import.meta.url)),
  output = process.argv[2],
  env = process.env;
const root = resolve(env.QA_RUN_TMPDIR, "random-v2"),
  out = env.QA_EVIDENCE_DIR,
  identity = "990007122";
const base = "http://127.0.0.1:35327",
  token = randomBytes(32).toString("hex");
for (const name of ["songs", "userdata/" + identity, "cache", "annual", "viewer-cache"])
  await mkdir(join(root, name), { recursive: true });
for (const name of [
  "song_data.json",
  "catalog_constants.json",
  "song_id2tjapath.json",
  "rating_structured_with_ids.json",
])
  await copyFile(join(env.TAIKO_RANDOM_V2_QA_SONGS, name), join(root, "songs", name));
// Only the center's rendering assets are shared. Scores and SQL stay in the disposable root.
await symlink(resolve(env.TAIKO_RANDOM_V2_QA_SONGS, "../assets"), join(root, "assets"), "dir");
await copyFile(env.TAIKO_RANDOM_V2_QA_SOURCE_CACHE, join(root, "viewer-cache/v2-constants.json"));
await writeFile(join(root, "config.json"), "{}");
const db = await mysql.createConnection({
  host: env.TAIKO_DB_HOST,
  port: Number(env.TAIKO_DB_PORT),
  user: env.TAIKO_DB_USER,
  password: env.TAIKO_DB_PASSWORD,
  database: env.TAIKO_DB_NAME,
});
const settings = {
  ...env,
  NODE_ENV: "production",
  NODE_OPTIONS: "--max-old-space-size=768 --import " + join(web, "scripts/ds/no-egress.mjs"),
  NITRO_HOST: "127.0.0.1",
  NITRO_PORT: "35327",
  NUXT_ANNUAL_STARTUP_MODE: "owned-qa",
  NUXT_REPO_ROOT: root,
  NUXT_USERDATA_DIR: join(root, "userdata"),
  NUXT_TAIKO_CONFIG_PATH: join(root, "config.json"),
  NUXT_ACCOUNT_CACHE_DIR: join(root, "cache"),
  NUXT_VIEWER_CACHE_DIR: join(root, "viewer-cache"),
  NUXT_ANNUAL_CACHE_DIR: join(root, "annual"),
  NUXT_V2_CONSTANTS_URL: base + "/offline-qa-source",
  NUXT_TAIKO_API_BASE: base,
  TAIKO_RUNTIME_ENV_FILE: join(root, "absent.env"),
  NUXT_VIEWER_ACCESS_LOG_PATH: join(root, "access.log"),
};
for (const prefix of ["NUXT_DB_", "NUXT_BOT_DB_"])
  for (const suffix of ["HOST", "PORT", "USER", "PASSWORD", "NAME"])
    settings[prefix + suffix] = env["TAIKO_DB_" + suffix];
let server, browser;
const checks = [];
try {
  const [[proof]] = await db.query("SELECT DATABASE() name,@@datadir dir");
  assert.ok(proof.name.endsWith("_test") && env.TAIKO_ALLOW_TEST_DB_MUTATION === "1");
  assert.equal(await realpath(proof.dir), await realpath(env.TAIKO_TEST_MYSQL_DATADIR));
  for (const sql of [...CREATE_FORUM_TABLES, ...FORUM_SCHEMA_MIGRATIONS, ACCOUNT_TITLE_TABLE_SQL]) {
    try {
      await db.execute(sql);
    } catch (e) {
      if (!["ER_DUP_FIELDNAME", "ER_DUP_KEYNAME"].includes(e.code)) throw e;
    }
  }
  await db.execute(
    "CREATE TABLE IF NOT EXISTS taiko_manual_accounts (taiko_id VARCHAR(25) PRIMARY KEY,nickname VARCHAR(100))",
  );
  await db.execute(
    "INSERT INTO web_user_accounts(id,username,email,password_hash,email_verified) VALUES (990311,'random-review','test@example.test','fixture',1)",
  );
  await db.execute("INSERT INTO forum_user_profiles(user_id,role) VALUES (990311,'user')");
  await db.execute(
    "INSERT INTO web_user_sessions(session_token,user_id,expires_at) VALUES (?,990311,DATE_ADD(NOW(),INTERVAL 1 DAY))",
    [token],
  );
  const log = await open(join(out, "random-v2-nitro.log"), "w");
  server = spawn(process.execPath, [resolve(output, "server/index.mjs")], {
    cwd: root,
    env: settings,
    stdio: ["ignore", log.fd, log.fd],
  });
  await log.close();
  let ready = false;
  for (let n = 0; n < 120 && !ready; n++) {
    assert.equal(server.exitCode, null, "candidate exited");
    try {
      ready = (await fetch(base + "/api/account/auth/me", { signal: AbortSignal.timeout(900) })).ok;
    } catch {}
    if (!ready) await new Promise((r) => setTimeout(r, 125));
  }
  assert.ok(ready, "candidate ready");
  const account = "/api/account/charts/v2-random-rating";
  const get = (path, session = false) =>
    fetch(base + path, {
      headers: session ? { Cookie: "stv_session=" + token } : {},
      signal: AbortSignal.timeout(45000),
    });
  const pub = await get("/api/content/random-v2-constants?songId=1&difficulty=oni");
  assert.equal(pub.status, 200);
  const info = await pub.json();
  assert.equal(info.mapping, "song_id+difficulty");
  assert.ok(info.items[0].small.mainConstant.mean >= 0);
  assert.deepEqual(info.items[0].flags, []);
  const originalCsv = await get("/api/taiko/data/constants_id_v2");
  assert.equal(originalCsv.status, 200);
  const hashBytes = (v) => createHash("sha256").update(v).digest("hex");
  const csvHash = hashBytes(Buffer.from(await originalCsv.arrayBuffer()));
  const baseline = await readFile(join(env.TAIKO_RANDOM_V2_QA_SONGS, "constants_id_v2.csv"));
  assert.equal(csvHash, hashBytes(baseline));
  checks.push({ public: info.coverage, dataQuality: info.dataQuality, overview: info.overview, version: info.datasetVersion, originalCsvHash: csvHash });
  const imagePath = "/api/account/charts/v2-random-b20";
  assert.equal((await get(imagePath)).status, 401);
  assert.equal((await get(imagePath, true)).status, 400);
  assert.equal((await get(account)).status, 401);
  assert.equal((await get(account, true)).status, 400);
  const browserCase = async (device, lang, theme, session, path, verify) => {
    const useWebKit = device.defaultBrowserType === "webkit" && Boolean(env.TAIKO_RANDOM_V2_QA_WEBKIT);
    const engine = useWebKit ? webkit : chromium;
    if (browser?.browserType() !== engine) {
      await browser?.close();
      browser = await engine.launch({
        headless: true,
        executablePath: useWebKit ? env.TAIKO_RANDOM_V2_QA_WEBKIT : "/usr/bin/chromium",
      });
    }
    const context = await browser.newContext({
      ...device,
      colorScheme: theme,
      locale: lang === "ja" ? "ja-JP" : "zh-CN",
    });
    try {
      await context.addCookies([
        { name: "taiko_theme", value: theme, url: base },
        { name: "viewer_locale", value: lang, url: base },
        ...(session ? [{ name: "stv_session", value: token, url: base }] : []),
      ]);
      await context.route("**/*", (r) =>
        new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
      );
      const page = await context.newPage(),
        errors = [];
      page.on("pageerror", (e) => errors.push(e.message.slice(0, 150)));
      const res = await page.goto(base + (lang === "ja" ? "/ja" : "") + path, {
        waitUntil: "domcontentloaded",
        timeout: 45000,
      });
      assert.equal(res.status(), 200, path);
      page.setDefaultTimeout(20000);
      await page.waitForFunction(
        () => document.getElementById("__nuxt")?.__vue_app__ && !window.useNuxtApp?.()?.isHydrating,
      );
      await page.waitForLoadState("networkidle");
      await verify(page);
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        "horizontal overflow",
      );
      assert.deepEqual(errors, []);
      checks.push({ path, lang, theme, width: page.viewportSize().width, engine: engine.name() });
    } finally {
      await context.close();
    }
  };
  const tool = "/tools/v2-random-rating",
    desktop = { viewport: { width: 1440, height: 900 } },
    android = devices["Pixel 7"],
    ios = devices["iPhone 13"];
  await browserCase(desktop, "zh", "light", false, tool, (p) =>
    p.locator("[data-need=login]").first().waitFor(),
  );
  await browserCase(android, "ja", "dark", true, tool, (p) =>
    p.locator("[data-need=binding]").first().waitFor(),
  );
  await db.execute(
    "INSERT INTO web_taiko_bindings(user_id,taiko_id,source,is_current,verified_title) VALUES (990311,?,'wahlap',1,'fixture')",
    [identity],
  );
  const chart = info.items[0],
    score = {
      song_no: 1,
      level: 4,
      good_cnt: chart.totalNotes,
      ok_cnt: 0,
      ng_cnt: 0,
      high_score: 950000,
      option_flg: [1.5, 0, 1, "10"],
      highscore_datetime: "2026-10-10 10:00:00",
    };
  const current = join(root, "userdata", identity + "data.json");

  const personal = async () => {
    const res = await get(account, true);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    return res.json();
  };
  const setFixtureScore = row => writeFile(current, JSON.stringify({ profile: { userid: identity }, songs: [row] }));
  await setFixtureScore({ ...score, option_flg: undefined });
  const defaultMode = await personal();
  assert.deepEqual(defaultMode.modeCounts, { normal: 1, small: 0, large: 0, unknown: 0 });
  assert.deepEqual(defaultMode.sameSampleOriginal, defaultMode.experimental);
  assert.equal(defaultMode.top20[0].usedConstant, chart.original.mainConstant);
  await setFixtureScore({ ...score, option_flg: [1, 0, 0, "00"] });
  assert.equal((await get(imagePath + "?revision=" + defaultMode.scoreRevision, true)).status, 409);
  assert.equal((await get(imagePath, true)).status, 422);
  const none = await personal();
  assert.deepEqual(none.sameSampleOriginal, none.experimental);
  assert.equal(none.modeCounts.unknown, 1);
  await browserCase(android, "zh", "dark", true, tool, (p) =>
    p.getByText("没有可识别的随机模式成绩").waitFor(),
  );
  await setFixtureScore(score);
  const mixed = await personal();
  assert.equal(mixed.top20[0].inverted, true);
  assert.equal(mixed.top20[0].scrollSpeed, 1.5);
  assert.equal(mixed.inversionCount, 1);
  assert.equal(mixed.top20[0].mode, "small");
  assert.equal(mixed.top20[0].usedConstant, chart.small.mainConstant.mean);
  assert.notEqual(mixed.experimental.rating, mixed.sameSampleOriginal.rating);
  const locales = {
    zh: JSON.parse(await readFile(join(web, "locales/zh.json"))),
    ja: JSON.parse(await readFile(join(web, "locales/ja.json"))),
  };
  for (const [device, lang, theme] of [
    [desktop, "ja", "light"],
    [android, "zh", "dark"],
    [ios, "ja", "dark"],
  ]) {
    await browserCase(device, lang, theme, true, tool, async (p) => {
      await p.getByText(lang === "zh" ? "1.5 倍速 · 小随+颠倒 · RT" : "1.5倍速 · きまぐれ＋あべこべ · RT", { exact: false }).first().waitFor();
      if (device === android) {
        const response = p.waitForResponse(r => r.url().includes(imagePath));
        await p.getByRole("button", { name: locales[lang].rv2.generateB20 }).click();
        const png = await response;
        assert.equal(png.status(), 200);
        assert.equal(png.headers()["content-type"], "image/png");
        assert.equal(png.headers()["cache-control"], "private, no-store");
        const download = p.locator('a[download="taiko-experimental-v2-b20.png"]');
        await download.waitFor();
        await p.waitForFunction(() => document.querySelector(".ir-frame img")?.naturalWidth > 0);
      }
      await p.getByRole("button", { name: locales[lang].rv2.generate, exact: true }).click();
      await p.getByText(lang === "zh" ? "1.5 倍速 · 小随+颠倒 · RT" : "1.5倍速 · きまぐれ＋あべこべ · RT", { exact: false }).first().waitFor();
    });
  }
  await browserCase(
    ios,
    "zh",
    "light",
    false,
    "/songs/constants?mode=large&star=8&sortBy=impact",
    async (p) => {
      await p.locator(".results li").first().waitFor();
      await p.getByRole("button", { name: "下一页" }).click();
      await p.waitForURL(/page=2/);
    },
  );
  for (const [id, difficulty, key] of [
    [1, 4, "ciDescription"],
    [1474, 4, "too_few_notes"],
    [28, 4, "chart_identity"],
  ]) {
    await browserCase(
      android,
      "zh",
      "light",
      false,
      "/songs/" + id + "?difficulty=" + difficulty,
      async (p) => {
        await p.getByText(locales.zh.rv2.panel, { exact: true }).click();
        await p
          .getByText(key === "ciDescription" ? "每种模式模拟 1,000 次" : locales.zh.rv2[key], {
            exact: false,
          })
          .first()
          .waitFor({ timeout: 15000 })
          .catch(async (e) => {
            if (key !== "ciDescription") throw e;
            await p.getByText("95% 置信区间衡量平均变化的估计误差", { exact: false }).first().waitFor();
          });
      },
    );
  }
  const missing = await get("/api/content/random-v2-constants?songId=1474&difficulty=oni");
  assert.equal((await missing.json()).missingReason, "too_few_notes");
  const mapPath = join(root, "songs/song_id2tjapath.json");
  await rename(mapPath, mapPath + ".held");
  try {
    await browserCase(desktop, "ja", "light", false, "/songs/constants?mode=small", (p) =>
      p.getByText(locales.ja.rv2.dataset_unavailable).waitFor(),
    );
    assert.equal((await get("/api/content/v2-constants")).status, 200);
  } finally {
    await rename(mapPath + ".held", mapPath);
  }
  for (const path of ["/tools/b30", "/tools/trend", "/", "/my"]) {
    const res = await get(path);
    assert.equal(res.status, 200, path);
  }
  checks.push({ authenticatedComparison: true, missingOptionsNormal: true, unknownOnly: true, skipped: true, outage: true });
} finally {
  await browser?.close();
  if (server && server.exitCode === null && !server.signalCode) {
    const closed = new Promise((r) => server.once("close", r));
    server.kill("SIGTERM");
    const timer = setTimeout(() => server.kill("SIGKILL"), 5000);
    await closed;
    clearTimeout(timer);
  }
  await db.end();
  await writeFile(join(out, "random-v2-browser.json"), JSON.stringify(checks, null, 2));
  console.log(JSON.stringify(checks));
}
