// ==UserScript==
// @name         Sakura Taiko Hiroba 成绩导出
// @namespace    https://viewer.sakura-bot.cn/
// @version      1.2.0
// @description  读取当前 Hiroba 卡片成绩，一键发送到 Viewer 导入或下载 JSON
// @match        https://donderhiroba.jp/*
// @downloadURL  https://viewer.sakura-bot.cn/userscripts/hiroba-export.user.js
// @updateURL    https://viewer.sakura-bot.cn/userscripts/hiroba-export.user.js
// @grant        none
// @inject-into  page
// @noframes
// @run-at       document-idle
// ==/UserScript==
"use strict";
(() => {
  // lib/hiroba-export/profile-art.mjs
  async function readArt(path, signal) {
    const timeout = new AbortController();
    const cancel = () => timeout.abort();
    signal.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(cancel, 5e3);
    try {
      const response = await fetch(path, { credentials: "same-origin", redirect: "error", signal: timeout.signal });
      if (!response.ok || !/^image\/(png|jpeg|gif|webp)\b/i.test(response.headers.get("content-type") || "")) return;
      const blob = await response.blob();
      if (blob.size > 256 * 1024) return;
      const image = await createImageBitmap(blob);
      try {
        if (image.width < 16 || image.height < 8 || image.width > 1024 || image.height > 320) return;
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        canvas.getContext("2d").drawImage(image, 0, 0);
        const png = canvas.toDataURL("image/png").split(",")[1];
        if (png && png.length <= 262144) return png;
      } finally {
        image.close();
      }
    } catch {
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
    }
  }
  async function readProfileArt(user, signal) {
    const [plate, dan] = await Promise.all([
      user.hasPlate && readArt("/imgsrc_titleplate.php", signal),
      user.hasDan && readArt("/imgsrc_danlabel.php?taiko_no=" + user.taikoNo, signal)
    ]);
    return { ...plate && { plate }, ...dan && { dan }, ...!user.hasDan && user.hasPlate && { dan: null } };
  }

  // lib/hiroba-export/parser.mjs
  var origin = "https://donderhiroba.jp";
  var difficulties = [["oni_ura", 5], ["oni", 4], ["hard", 3], ["normal", 2], ["easy", 1]];
  function documentFor(html) {
    if (!html || /指定されたページは存在しません|非公開のため|閲覧できません/.test(html) || /<html\b/i.test(html) && !/<\/html\s*>/i.test(html)) throw Error("\u6210\u7EE9\u9875\u9762\u4E0D\u5B8C\u6574\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6");
    return new DOMParser().parseFromString(html, "text/html");
  }
  function profile(html) {
    const dom = documentFor(html), area = dom.querySelector("#mydon_area");
    const match = area?.textContent.match(/太鼓番\s*[：:]\s*([0-9]{10,14})/) || area?.querySelector(".detail")?.textContent.match(/\b([0-9]{10,14})\b/);
    if (!match) throw Error("\u8BF7\u5148\u5728 Hiroba \u767B\u5F55\u5E76\u9009\u62E9\u81EA\u5DF1\u7684\u5361\u7247");
    const names = area.querySelectorAll(":scope > div");
    return {
      taikoNo: match[1],
      title: names[0]?.textContent.trim() || "",
      hasPlate: !!area.querySelector('img[src*="imgsrc_titleplate.php"]'),
      hasDan: !!area.querySelector('img[src*="imgsrc_danlabel.php"]'),
      nickname: names[1]?.querySelector("div")?.textContent.trim() || ""
    };
  }
  function crownToken(src) {
    const filename = new URL(String(src || ""), origin).pathname.split("/").pop().toLowerCase();
    const token = filename.match(/^crown_(?:large_|button_)?(.+)\.(?:png|webp|gif|svg)$/)?.[1];
    return token?.replace(/_\d{3,4}$/, "").replace(/^played_/, "");
  }
  function crown(src) {
    const token = crownToken(src);
    return {
      0: "played",
      1: "silver",
      2: "gold",
      3: "dondaful",
      played: "played",
      silver: "silver",
      gold: "gold",
      dondaful: "dondaful",
      donderfull: "dondaful"
    }[token] || null;
  }
  function list(html, genre, levels, taikoNo) {
    const dom = documentFor(html), tasks = /* @__PURE__ */ new Map();
    if (dom.querySelector("#mydon_area") && profile(html).taikoNo !== taikoNo) throw Error("Hiroba \u5361\u7247\u5DF2\u5207\u6362\uFF0C\u8BF7\u91CD\u65B0\u5BFC\u51FA");
    let catalogued = 0;
    for (const box of dom.querySelectorAll(".contentBox")) {
      const title = box.querySelector(".songName, .songNameArea span");
      const buttons = box.querySelector(".buttonList");
      if (!title && !buttons) continue;
      if (!title || !buttons) throw Error("\u6B4C\u66F2\u5217\u8868\u4E0D\u5B8C\u6574\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6");
      let count = 0;
      for (const image of buttons.querySelectorAll("img")) {
        const src = image.getAttribute("src") || "";
        if (!src.includes("crown_") && !image.classList.contains("crown")) continue;
        if (crownToken(src) === "none") {
          count++;
          continue;
        }
        const state = crown(src), link = image.closest("a");
        if (!link) {
          const imageLevel = difficulties.find(([name]) => [...image.classList].some((c) => c.includes(name)))?.[1];
          if (imageLevel && !levels.includes(imageLevel)) {
            count++;
            continue;
          }
          const filename = new URL(src, origin).pathname.split("/").pop().slice(0, 100);
          throw Error(`\u6B4C\u66F2\u5206\u7C7B ${genre} \u7684\u738B\u51A0\u7F3A\u5C11\u8C31\u9762\u94FE\u63A5\uFF08${filename}\uFF09\uFF0C\u8BF7\u66F4\u65B0\u811A\u672C\uFF1B\u82E5\u4ECD\u62A5\u9519\u8BF7\u63D0\u4F9B\u6B64\u6587\u4EF6\u540D`);
        }
        const url = new URL(link.getAttribute("href"), origin);
        const song = url.searchParams.get("song_no");
        const explicit = url.searchParams.get("level");
        const level = explicit ? Number(explicit) : difficulties.find(([name]) => [...image.classList].some((c) => c.includes(name)))?.[1];
        if (url.origin !== origin || url.pathname !== "/score_detail.php" || !/^[0-9]+$/.test(song || "") || !Number.isSafeInteger(Number(song)) || Number(song) <= 0 || ![1, 2, 3, 4, 5].includes(level) || url.searchParams.has("genre") && url.searchParams.get("genre") !== String(genre))
          throw Error("\u6B4C\u66F2\u5217\u8868\u7684\u8C31\u9762\u6807\u8BC6\u65E0\u6548");
        count++;
        if (levels.includes(level)) tasks.set(`${song}:${level}`, { song: Number(song), level, crown: state });
      }
      if (!count) throw Error("\u6B4C\u66F2\u5217\u8868\u7F3A\u5C11\u738B\u51A0\u4FE1\u606F");
      catalogued += count;
    }
    if (!catalogued) throw Error("\u6B4C\u66F2\u5217\u8868\u4E3A\u7A7A\u6216\u767B\u5F55\u5DF2\u5931\u6548\uFF0C\u8BF7\u91CD\u65B0\u767B\u5F55\u540E\u5BFC\u51FA");
    return [...tasks.values()];
  }
  function number(text) {
    const value = String(text).trim().match(/^(?:[^0-9-]*)([0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:[^0-9]*)$/);
    if (!value) throw Error("\u6210\u7EE9\u6570\u5B57\u683C\u5F0F\u65E0\u6CD5\u8BC6\u522B");
    const parsed = Number(value[1].replaceAll(",", ""));
    if (!Number.isSafeInteger(parsed) || parsed < 0) throw Error("\u6210\u7EE9\u6570\u5B57\u65E0\u6548");
    return parsed;
  }
  function detail(html, task, taikoNo) {
    const dom = documentFor(html);
    if (dom.querySelector("#mydon_area") && profile(html).taikoNo !== taikoNo) throw Error("Hiroba \u5361\u7247\u5DF2\u5207\u6362\uFF0C\u8BF7\u91CD\u65B0\u5BFC\u51FA");
    for (const table of dom.querySelectorAll(".scoreDetailTable"))
      if (table.querySelector(".section_crown") && table.querySelector(".section_lavel")) table.remove();
    const status = dom.querySelector(".scoreDetailStatus .crown[src]");
    const scores = dom.querySelectorAll(".high_score");
    const state = crown(status?.getAttribute("src"));
    if (!state || scores.length !== 1) throw Error(`\u8C31\u9762 ${task.song}/${task.level} \u8BE6\u60C5\u4E0D\u5B8C\u6574`);
    const row = { song_no: task.song, level: task.level, high_score: number(scores[0].textContent), _hiroba_crown: state };
    const rank = dom.querySelector(".scoreDetailStatus .best_score_icon")?.getAttribute("src")?.match(/best_score_rank_([2-8])_640/)?.[1];
    if (rank) row.best_score_rank = Number(rank);
    for (const [key, selector] of Object.entries({
      good_cnt: ".good_cnt",
      ok_cnt: ".ok_cnt",
      ng_cnt: ".ng_cnt",
      pound_cnt: ".pound_cnt",
      combo_cnt: ".combo_cnt",
      stage_cnt: ".stage_cnt",
      clear_cnt: ".clear_cnt",
      full_combo_cnt: ".full_combo_cnt",
      dondaful_combo_cnt: ".dondaful_combo_cnt, .dondafull_combo_cnt"
    })) {
      const node = dom.querySelector(selector);
      if (node) row[key] = number(node.textContent);
    }
    return row;
  }
  function exportFile(user, levels, songs, exportedAt = (/* @__PURE__ */ new Date()).toISOString()) {
    return {
      format: "sakura-hiroba-scores",
      version: 1,
      taikoNo: user.taikoNo,
      nickname: user.nickname,
      title: user.title,
      art: user.art,
      exportedAt,
      complete: true,
      scope: { genres: [1, 2, 3, 4, 5, 6, 7, 8], levels },
      expectedCharts: songs.length,
      songs
    };
  }

  // utils/hirobaBrowserExport.ts
  var HIROBA_EXPORT_FORMAT = "sakura-hiroba-scores";
  var HIROBA_EXPORT_MAX_BYTES = 10 * 1024 * 1024;
  function parseHirobaBrowserExport(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const data = value;
    if (!("format" in data)) return null;
    if (data.format !== HIROBA_EXPORT_FORMAT || data.version !== 1) throw Error("\u4E0D\u652F\u6301\u7684 Hiroba \u5BFC\u51FA\u6587\u4EF6\u7248\u672C");
    if (typeof data.taikoNo !== "string" || !/^[0-9]{10,14}$/.test(data.taikoNo)) throw Error("\u5BFC\u51FA\u6587\u4EF6\u7F3A\u5C11\u6709\u6548\u7684\u592A\u9F13\u756A");
    if (data.complete !== true || !Array.isArray(data.songs) || data.expectedCharts !== data.songs.length || !Number.isSafeInteger(data.expectedCharts) || data.expectedCharts < 0 || data.expectedCharts > 2e4)
      throw Error("\u6210\u7EE9\u91C7\u96C6\u4E0D\u5B8C\u6574\uFF0C\u8BF7\u5728 Hiroba \u91CD\u65B0\u5BFC\u51FA");
    if (typeof data.exportedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T.*Z$/.test(data.exportedAt) || !Number.isFinite(Date.parse(data.exportedAt)) || Date.parse(data.exportedAt) > Date.now() + 3e5)
      throw Error("\u5BFC\u51FA\u65F6\u95F4\u65E0\u6548\uFF0C\u8BF7\u68C0\u67E5\u8BBE\u5907\u65F6\u95F4\u5E76\u91CD\u65B0\u5BFC\u51FA");
    const scope = data.scope;
    if (!scope || !Array.isArray(scope.genres) || scope.genres.some((value2) => !Number.isInteger(value2)) || [...scope.genres].sort().join(",") !== "1,2,3,4,5,6,7,8" || !Array.isArray(scope.levels) || !scope.levels.length || new Set(scope.levels).size !== scope.levels.length || scope.levels.some((level) => !Number.isInteger(level) || level < 1 || level > 5))
      throw Error("\u5BFC\u51FA\u8303\u56F4\u65E0\u6548\uFF0C\u8BF7\u91CD\u65B0\u5BFC\u51FA");
    return data;
  }

  // utils/hirobaBrowserTransfer.ts
  var VIEWER_ORIGIN = "https://viewer.sakura-bot.cn";
  var prefix = "sakura-hiroba-transfer:";
  function validatePayload(payload) {
    if (new Blob([JSON.stringify(payload)]).size > HIROBA_EXPORT_MAX_BYTES) throw Error("\u6210\u7EE9\u6570\u636E\u8D85\u8FC7 10 MiB");
    const data = parseHirobaBrowserExport(payload);
    if (!data) throw Error("\u8BF7\u91CD\u65B0\u8BFB\u53D6 Hiroba \u6210\u7EE9");
    return data;
  }
  function sendHirobaToViewer(payload, done, source = window) {
    const data = validatePayload(payload);
    const channel = source.crypto.randomUUID();
    let popup = null;
    let settled = false;
    let timer;
    const deadline = Date.now() + 10 * 60 * 1e3;
    function finish(result) {
      if (settled) return;
      settled = true;
      source.removeEventListener("message", receive);
      source.clearInterval(timer);
      done(result);
    }
    function receive(event) {
      if (event.origin !== VIEWER_ORIGIN || event.source !== popup || !popup || event.data?.channel !== channel) return;
      if (event.data.type === prefix + "ready") popup.postMessage({ type: prefix + "data", channel, payload: data }, VIEWER_ORIGIN);
      if (event.data.type === prefix + "result" && event.data.taikoNo === data.taikoNo && typeof event.data.ok === "boolean")
        finish({ ok: event.data.ok, message: String(event.data.message || "").slice(0, 300), result: event.data.result });
    }
    source.addEventListener("message", receive);
    try {
      popup = source.open(`${VIEWER_ORIGIN}/account/hiroba-import?channel=${channel}`, "_blank");
    } catch (error) {
      source.removeEventListener("message", receive);
      throw error;
    }
    if (!popup) {
      source.removeEventListener("message", receive);
      throw Error("\u8BF7\u5141\u8BB8\u6253\u5F00 Viewer \u7A97\u53E3\uFF0C\u518D\u70B9\u51FB\u53D1\u9001\uFF1B\u4E5F\u53EF\u4EE5\u4E0B\u8F7D JSON \u5BFC\u5165");
    }
    timer = source.setInterval(() => {
      if (popup?.closed) finish({ ok: false, message: "Viewer \u7A97\u53E3\u5DF2\u5173\u95ED\uFF0C\u53EF\u91CD\u65B0\u53D1\u9001\u6216\u4E0B\u8F7D JSON" });
      else if (Date.now() > deadline) finish({ ok: false, message: "\u7B49\u5F85 Viewer \u8D85\u65F6\uFF0C\u53EF\u91CD\u65B0\u53D1\u9001\u6216\u4E0B\u8F7D JSON" });
    }, 1e3);
    return () => finish({ ok: false, message: "\u53D1\u9001\u5DF2\u53D6\u6D88" });
  }

  // lib/hiroba-export/entry.mjs
  if (window.top === window.self && !document.getElementById("sakura-hiroba-export")) {
    const host = document.createElement("div");
    host.id = "sakura-hiroba-export";
    document.body.append(host);
    const panel = host.attachShadow({ mode: "open" });
    panel.innerHTML = `<style>
    :host{position:fixed;right:14px;bottom:14px;z-index:2147483000;width:min(310px,calc(100vw - 28px));color:#292d34;font:14px/1.6 system-ui,sans-serif}
    section{background:#fff;border:1px solid #dadde2;border-top:4px solid #d64d42;border-radius:12px;padding:16px;box-shadow:0 6px 28px #0002}
    h2{font-size:17px;margin:0 0 10px}label{display:flex;align-items:center;gap:10px}select,button{font:inherit;border:1px solid #bbc0c7;border-radius:6px;padding:6px 10px;background:#fff;color:inherit}
    button{cursor:pointer}button:disabled{opacity:.5;cursor:default}button:focus-visible,select:focus-visible,a:focus-visible{outline:3px solid #2379b8;outline-offset:3px}
    .actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.primary{background:#d64d42;color:white;border-color:#d64d42}p{margin:10px 0 0;overflow-wrap:anywhere}
    a{color:#176398}.note{font-size:12px;color:#626972}progress{width:100%;height:10px;margin-top:10px}.hide{display:none}
  </style><section aria-label="Hiroba \u6210\u7EE9\u5BFC\u51FA"><h2>\u5BFC\u51FA Hiroba \u6210\u7EE9</h2>
    <label>\u8303\u56F4<select aria-label="\u5BFC\u51FA\u8303\u56F4"><option value="oni">\u9B3C\uFF0F\u91CC\u9B3C</option><option value="all">\u5168\u90E8\u96BE\u5EA6</option></select></label>
    <div class="actions"><button class="primary" data-start>\u8BFB\u53D6\u6210\u7EE9</button><button data-cancel disabled>\u53D6\u6D88</button><button class="primary" data-send disabled>\u53D1\u9001\u5E76\u5BFC\u5165</button><button data-download disabled>\u4E0B\u8F7D JSON</button></div>
    <progress value="0" max="1" aria-label="\u6210\u7EE9\u8BFB\u53D6\u8FDB\u5EA6"></progress><p role="status" aria-live="polite">\u767B\u5F55\u5E76\u9009\u62E9\u5361\u7247\u540E\uFF0C\u70B9\u51FB\u8BFB\u53D6\u6210\u7EE9\u3002</p>
    <p class="note">\u540C\u65F6\u8BFB\u53D6\u6635\u79F0\u3001\u79F0\u53F7\u548C\u6BB5\u4F4D\u724C\u3002\u8BF7\u4FDD\u6301\u5F53\u524D\u5361\u7247\u4E0D\u53D8\u3002\u5BC6\u7801\u548C\u767B\u5F55\u51ED\u636E\u4E0D\u4F1A\u5BFC\u51FA\u3002</p>
    <p><a href="https://viewer.sakura-bot.cn/account/songs" target="_blank" rel="noopener noreferrer">\u524D\u5F80 Viewer \u5BFC\u5165\u6210\u7EE9</a></p>
    <p><a href="https://viewer.sakura-bot.cn/docs/hiroba-import" target="_blank" rel="noopener noreferrer">\u624B\u673A\u5B89\u88C5\u4E0E\u4F7F\u7528\u6559\u7A0B</a></p>
  </section>`;
    const start = panel.querySelector("[data-start]"), cancel = panel.querySelector("[data-cancel]");
    const download = panel.querySelector("[data-download]"), select = panel.querySelector("select");
    const send = panel.querySelector("[data-send]");
    const status = panel.querySelector('[role="status"]'), progress = panel.querySelector("progress");
    let controller, output;
    const sleep = (ms) => new Promise((resolve, reject) => {
      const signal = controller.signal;
      if (signal.aborted) return reject(new DOMException("Aborted", "AbortError"));
      const abort = () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", abort);
        resolve();
      }, ms);
      signal.addEventListener("abort", abort, { once: true });
    });
    async function read(path, params = {}) {
      const url = new URL(path, location.origin);
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await fetch(url, { credentials: "same-origin", redirect: "error", signal: controller.signal });
          if (!response.ok) throw Error(`\u9875\u9762\u8BFB\u53D6\u5931\u8D25\uFF08${response.status}\uFF09`);
          const result = new URL(response.url);
          if (result.origin !== location.origin || result.pathname !== url.pathname || [...url.searchParams].some(([k, v]) => result.searchParams.get(k) !== v)) throw Error("\u767B\u5F55\u5DF2\u5931\u6548\u6216\u9875\u9762\u53D1\u751F\u8DF3\u8F6C");
          return await response.text();
        } catch (error) {
          if (controller.signal.aborted || attempt === 1) throw error;
          await sleep(1200);
        }
      }
    }
    start.addEventListener("click", async () => {
      controller = new AbortController();
      output = void 0;
      start.disabled = select.disabled = true;
      cancel.disabled = false;
      download.disabled = send.disabled = true;
      progress.value = 0;
      progress.max = 1;
      const levels = select.value === "all" ? [1, 2, 3, 4, 5] : [4, 5];
      try {
        status.textContent = "\u6B63\u5728\u8BFB\u53D6\u5F53\u524D\u5361\u7247\u2026";
        const user = profile(await read("/mypage_top.php"));
        user.art = await readProfileArt(user, controller.signal);
        const tasks = /* @__PURE__ */ new Map();
        for (let genre = 1; genre <= 8; genre++) {
          status.textContent = `\u592A\u9F13\u756A ${user.taikoNo} \xB7 \u6B4C\u66F2\u5206\u7C7B ${genre}/8`;
          for (const task of list(await read("/score_list.php", { genre }), genre, levels, user.taikoNo))
            tasks.set(`${task.song}:${task.level}`, task);
          await sleep(350);
        }
        if (tasks.size > 2e4) throw Error("\u8C31\u9762\u6570\u91CF\u5F02\u5E38\uFF0C\u8BF7\u91CD\u65B0\u767B\u5F55\u540E\u91CD\u8BD5");
        const queue = [...tasks.values()], songs = [];
        progress.max = Math.max(queue.length, 1);
        let index = 0;
        async function worker() {
          while (index < queue.length) {
            const task = queue[index++];
            const row = detail(await read("/score_detail.php", { song_no: task.song, level: task.level }), task, user.taikoNo);
            songs.push(row);
            progress.value = songs.length;
            status.textContent = `\u592A\u9F13\u756A ${user.taikoNo} \xB7 \u5DF2\u8BFB\u53D6 ${songs.length}/${queue.length} \u5F20\u8C31\u9762`;
            await sleep(350);
          }
        }
        async function runWorker() {
          try {
            await worker();
          } catch (error) {
            controller.abort(error);
            throw error;
          }
        }
        const results = await Promise.allSettled([runWorker(), runWorker()]);
        const failed = results.find((result) => result.status === "rejected");
        if (failed) throw failed.reason;
        if (profile(await read("/mypage_top.php")).taikoNo !== user.taikoNo) throw Error("\u5361\u7247\u5DF2\u5207\u6362\uFF0C\u672C\u6B21\u672A\u751F\u6210\u5BFC\u51FA\u6587\u4EF6\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6");
        if (songs.length !== queue.length) throw Error("\u6210\u7EE9\u91C7\u96C6\u4E0D\u5B8C\u6574\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6");
        songs.sort((a, b) => a.song_no - b.song_no || a.level - b.level);
        output = exportFile(user, levels, songs);
        progress.value = progress.max;
        status.textContent = `\u592A\u9F13\u756A ${user.taikoNo} \xB7 ${songs.length} \u5F20\u8C31\u9762\u5DF2\u8BFB\u53D6\uFF0C\u53EF\u4EE5\u53D1\u9001\u5E76\u5BFC\u5165\u3002`;
        download.disabled = send.disabled = false;
      } catch (error) {
        const aborted = controller.signal.reason === "user";
        controller.abort();
        output = void 0;
        status.textContent = aborted ? "\u5DF2\u53D6\u6D88\uFF0C\u672C\u6B21\u672A\u751F\u6210\u5BFC\u51FA\u6587\u4EF6\u3002" : `${error.message || "\u8BFB\u53D6\u5931\u8D25"}\u3002\u672C\u6B21\u672A\u751F\u6210\u5BFC\u51FA\u6587\u4EF6\u3002`;
      } finally {
        start.disabled = select.disabled = false;
        cancel.disabled = true;
      }
    });
    cancel.addEventListener("click", () => controller?.abort("user"));
    send.addEventListener("click", () => {
      if (!output) return;
      start.disabled = select.disabled = send.disabled = true;
      status.textContent = "\u5DF2\u6253\u5F00 Viewer\uFF0C\u8BF7\u5728\u65B0\u7A97\u53E3\u767B\u5F55\u5E76\u7B49\u5F85\u5BFC\u5165\u5B8C\u6210\u3002";
      const finish = (result) => {
        start.disabled = select.disabled = send.disabled = false;
        status.textContent = result.ok ? `\u592A\u9F13\u756A ${output.taikoNo} \xB7 \u5BFC\u5165\u5B8C\u6210\uFF1A\u65B0\u589E ${result.result?.created || 0}\uFF0C\u66F4\u65B0 ${result.result?.updated || 0}\uFF0C\u65E0\u53D8\u5316 ${result.result?.unchanged || 0}\uFF0C\u4FDD\u7559\u9501\u5B9A ${result.result?.locked || 0}\uFF0C\u8DF3\u8FC7 ${result.result?.skipped || 0}\u3002` : `\u53D1\u9001\u672A\u5B8C\u6210\uFF1A${result.message || "\u8BF7\u5728 Viewer \u68C0\u67E5\u5F53\u524D\u7ED1\u5B9A\u540E\u91CD\u8BD5"}\u3002\u6210\u7EE9\u4ECD\u53EF\u4E0B\u8F7D\u3002`;
      };
      try {
        sendHirobaToViewer(output, finish);
      } catch (error) {
        finish({ ok: false, message: error.message });
      }
    });
    download.addEventListener("click", () => {
      if (!output) return;
      const blob = new Blob([JSON.stringify(output, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = url;
      a.download = `hiroba-${output.taikoNo}-${output.exportedAt.replace(/[:.]/g, "-")}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 3e4);
    });
  }
})();
