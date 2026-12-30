// ==UserScript==
// @name         Sakura Taiko Hiroba 成绩导出
// @namespace    https://viewer.sakura-bot.cn/
// @version      1.0.0
// @description  在已登录的 Hiroba 页面导出当前卡片成绩为 JSON
// @match        https://donderhiroba.jp/*
// @downloadURL  https://viewer.sakura-bot.cn/userscripts/hiroba-export.user.js
// @updateURL    https://viewer.sakura-bot.cn/userscripts/hiroba-export.user.js
// @grant        none
// @noframes
// @run-at       document-idle
// ==/UserScript==
"use strict";
(() => {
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
    return { taikoNo: match[1], nickname: names[1]?.querySelector("div")?.textContent.trim() || "" };
  }
  function crown(src) {
    const token = String(src).match(/crown_(?:large_|button_)?(\d+|\w+)_640/)?.[1]?.replace(/^played_/, "");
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
        if (/crown_(?:button|large)_none/.test(src)) {
          count++;
          continue;
        }
        const state = crown(src), link = image.closest("a");
        if (!state || !link) throw Error("\u65E0\u6CD5\u8BC6\u522B\u6B4C\u66F2\u5217\u8868\u4E2D\u7684\u738B\u51A0");
        const url = new URL(link.getAttribute("href"), origin);
        const song = url.searchParams.get("song_no");
        const explicit = url.searchParams.get("level");
        const level = explicit ? Number(explicit) : difficulties.find(([name]) => [...image.classList].some((c) => c.includes(name)))?.[1];
        if (url.origin !== origin || !/^[0-9]+$/.test(song || "") || !Number.isSafeInteger(Number(song)) || Number(song) <= 0 || ![1, 2, 3, 4, 5].includes(level) || url.searchParams.has("genre") && url.searchParams.get("genre") !== String(genre))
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
      exportedAt,
      complete: true,
      scope: { genres: [1, 2, 3, 4, 5, 6, 7, 8], levels },
      expectedCharts: songs.length,
      songs
    };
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
    <div class="actions"><button class="primary" data-start>\u8BFB\u53D6\u6210\u7EE9</button><button data-cancel disabled>\u53D6\u6D88</button><button data-download disabled>\u4E0B\u8F7D JSON</button></div>
    <progress value="0" max="1" aria-label="\u6210\u7EE9\u8BFB\u53D6\u8FDB\u5EA6"></progress><p role="status" aria-live="polite">\u767B\u5F55\u5E76\u9009\u62E9\u5361\u7247\u540E\uFF0C\u70B9\u51FB\u8BFB\u53D6\u6210\u7EE9\u3002</p>
    <p class="note">\u8BFB\u53D6\u65F6\u8BF7\u4FDD\u6301\u5F53\u524D\u5361\u7247\u4E0D\u53D8\u3002\u5BC6\u7801\u548C\u767B\u5F55\u51ED\u636E\u4E0D\u4F1A\u5BFC\u51FA\u3002</p>
    <p><a href="https://viewer.sakura-bot.cn/account/songs" target="_blank" rel="noopener noreferrer">\u524D\u5F80 Viewer \u5BFC\u5165\u6210\u7EE9</a></p>
  </section>`;
    const start = panel.querySelector("[data-start]"), cancel = panel.querySelector("[data-cancel]");
    const download = panel.querySelector("[data-download]"), select = panel.querySelector("select");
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
      download.disabled = true;
      progress.value = 0;
      progress.max = 1;
      const levels = select.value === "all" ? [1, 2, 3, 4, 5] : [4, 5];
      try {
        status.textContent = "\u6B63\u5728\u8BFB\u53D6\u5F53\u524D\u5361\u7247\u2026";
        const user = profile(await read("/mypage_top.php"));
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
        status.textContent = `\u592A\u9F13\u756A ${user.taikoNo} \xB7 ${songs.length} \u5F20\u8C31\u9762\u5DF2\u8BFB\u53D6\uFF0C\u53EF\u4EE5\u4E0B\u8F7D JSON\u3002`;
        download.disabled = false;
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
