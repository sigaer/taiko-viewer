// ==UserScript==
// @name         Sakura Taiko Hiroba 成绩导出
// @name:ja      Sakura Taiko ドンだーひろば成績の取り込み
// @namespace    https://viewer.sakura-bot.cn/
// @version      1.3.0
// @description  读取当前 Hiroba 卡片成绩，一键发送到 Viewer 导入或下载 JSON
// @description:ja 選択中のカードの成績を Viewer に送信するか、JSON に保存します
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
  // utils/hirobaMessages.ts
  var japanese = {
    "\u6210\u7EE9\u9875\u9762\u4E0D\u5B8C\u6574\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6": "\u6210\u7E3E\u30DA\u30FC\u30B8\u304C\u4E0D\u5B8C\u5168\u3067\u3059\u3002\u3082\u3046\u4E00\u5EA6\u8AAD\u307F\u8FBC\u3093\u3067\u304F\u3060\u3055\u3044",
    "\u8BF7\u5148\u5728 Hiroba \u767B\u5F55\u5E76\u9009\u62E9\u81EA\u5DF1\u7684\u5361\u7247": "\u30C9\u30F3\u3060\u30FC\u3072\u308D\u3070\u306B\u30ED\u30B0\u30A4\u30F3\u3057\u3066\u81EA\u5206\u306E\u30AB\u30FC\u30C9\u3092\u9078\u3093\u3067\u304F\u3060\u3055\u3044",
    "Hiroba \u5361\u7247\u5DF2\u5207\u6362\uFF0C\u8BF7\u91CD\u65B0\u5BFC\u51FA": "\u30AB\u30FC\u30C9\u304C\u5207\u308A\u66FF\u308F\u308A\u307E\u3057\u305F\u3002\u3082\u3046\u4E00\u5EA6\u8AAD\u307F\u8FBC\u3093\u3067\u304F\u3060\u3055\u3044",
    "\u6B4C\u66F2\u5217\u8868\u4E0D\u5B8C\u6574\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6": "\u697D\u66F2\u30EA\u30B9\u30C8\u304C\u4E0D\u5B8C\u5168\u3067\u3059\u3002\u3082\u3046\u4E00\u5EA6\u8AAD\u307F\u8FBC\u3093\u3067\u304F\u3060\u3055\u3044",
    "\u6B4C\u66F2\u5217\u8868\u7684\u8C31\u9762\u6807\u8BC6\u65E0\u6548": "\u697D\u66F2\u30EA\u30B9\u30C8\u306E\u8B5C\u9762 ID \u304C\u7121\u52B9\u3067\u3059",
    "\u6B4C\u66F2\u5217\u8868\u7F3A\u5C11\u738B\u51A0\u4FE1\u606F": "\u697D\u66F2\u30EA\u30B9\u30C8\u306B\u738B\u51A0\u306E\u60C5\u5831\u304C\u3042\u308A\u307E\u305B\u3093",
    "\u6B4C\u66F2\u5217\u8868\u4E3A\u7A7A\u6216\u767B\u5F55\u5DF2\u5931\u6548\uFF0C\u8BF7\u91CD\u65B0\u767B\u5F55\u540E\u5BFC\u51FA": "\u697D\u66F2\u30EA\u30B9\u30C8\u304C\u7A7A\u304B\u3001\u30ED\u30B0\u30A4\u30F3\u306E\u6709\u52B9\u671F\u9650\u304C\u5207\u308C\u307E\u3057\u305F\u3002\u518D\u5EA6\u30ED\u30B0\u30A4\u30F3\u3057\u3066\u304F\u3060\u3055\u3044",
    "\u6210\u7EE9\u6570\u5B57\u683C\u5F0F\u65E0\u6CD5\u8BC6\u522B": "\u6210\u7E3E\u306E\u6570\u5024\u3092\u8AAD\u307F\u53D6\u308C\u307E\u305B\u3093",
    "\u6210\u7EE9\u6570\u5B57\u65E0\u6548": "\u6210\u7E3E\u306E\u6570\u5024\u304C\u7121\u52B9\u3067\u3059",
    "\u767B\u5F55\u5DF2\u5931\u6548\u6216\u9875\u9762\u53D1\u751F\u8DF3\u8F6C": "\u30ED\u30B0\u30A4\u30F3\u306E\u6709\u52B9\u671F\u9650\u304C\u5207\u308C\u305F\u304B\u3001\u30DA\u30FC\u30B8\u304C\u79FB\u52D5\u3057\u307E\u3057\u305F",
    "\u8C31\u9762\u6570\u91CF\u5F02\u5E38\uFF0C\u8BF7\u91CD\u65B0\u767B\u5F55\u540E\u91CD\u8BD5": "\u8B5C\u9762\u6570\u306B\u554F\u984C\u304C\u3042\u308A\u307E\u3059\u3002\u30ED\u30B0\u30A4\u30F3\u3057\u76F4\u3057\u3066\u304F\u3060\u3055\u3044",
    "\u5361\u7247\u5DF2\u5207\u6362\uFF0C\u672C\u6B21\u672A\u751F\u6210\u5BFC\u51FA\u6587\u4EF6\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6": "\u30AB\u30FC\u30C9\u304C\u5207\u308A\u66FF\u308F\u308A\u307E\u3057\u305F\u3002\u3082\u3046\u4E00\u5EA6\u8AAD\u307F\u8FBC\u3093\u3067\u304F\u3060\u3055\u3044",
    "\u6210\u7EE9\u91C7\u96C6\u4E0D\u5B8C\u6574\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6": "\u6210\u7E3E\u304C\u4E00\u90E8\u6B20\u3051\u3066\u3044\u307E\u3059\u3002\u3082\u3046\u4E00\u5EA6\u8AAD\u307F\u8FBC\u3093\u3067\u304F\u3060\u3055\u3044",
    "\u6210\u7EE9\u6570\u636E\u8D85\u8FC7 10 MiB": "\u6210\u7E3E\u30C7\u30FC\u30BF\u304C 10 MiB \u3092\u8D85\u3048\u3066\u3044\u307E\u3059",
    "\u8BF7\u91CD\u65B0\u8BFB\u53D6 Hiroba \u6210\u7EE9": "\u30C9\u30F3\u3060\u30FC\u3072\u308D\u3070\u306E\u6210\u7E3E\u3092\u3082\u3046\u4E00\u5EA6\u8AAD\u307F\u8FBC\u3093\u3067\u304F\u3060\u3055\u3044",
    "\u8BF7\u5141\u8BB8\u6253\u5F00 Viewer \u7A97\u53E3\uFF0C\u518D\u70B9\u51FB\u53D1\u9001\uFF1B\u4E5F\u53EF\u4EE5\u4E0B\u8F7D JSON \u5BFC\u5165": "\u30DD\u30C3\u30D7\u30A2\u30C3\u30D7\u3092\u8A31\u53EF\u3057\u3066\u518D\u9001\u3059\u308B\u304B\u3001JSON \u3092\u4FDD\u5B58\u3057\u3066\u53D6\u308A\u8FBC\u3093\u3067\u304F\u3060\u3055\u3044",
    "Viewer \u7A97\u53E3\u5DF2\u5173\u95ED\uFF0C\u53EF\u91CD\u65B0\u53D1\u9001\u6216\u4E0B\u8F7D JSON": "Viewer \u306E\u30BF\u30D6\u304C\u9589\u3058\u307E\u3057\u305F\u3002\u518D\u9001\u3059\u308B\u304B JSON \u3092\u4FDD\u5B58\u3057\u3066\u304F\u3060\u3055\u3044",
    "\u7B49\u5F85 Viewer \u8D85\u65F6\uFF0C\u53EF\u91CD\u65B0\u53D1\u9001\u6216\u4E0B\u8F7D JSON": "Viewer \u306E\u5FDC\u7B54\u304C\u3042\u308A\u307E\u305B\u3093\u3002\u518D\u9001\u3059\u308B\u304B JSON \u3092\u4FDD\u5B58\u3057\u3066\u304F\u3060\u3055\u3044",
    "\u53D1\u9001\u5DF2\u53D6\u6D88": "\u9001\u4FE1\u3092\u30AD\u30E3\u30F3\u30BB\u30EB\u3057\u307E\u3057\u305F",
    "\u8BF7\u5728 Hiroba \u811A\u672C\u4E2D\u70B9\u51FB\u300C\u53D1\u9001\u5E76\u5BFC\u5165\u300D": "\u30C9\u30F3\u3060\u30FC\u3072\u308D\u3070\u3067\u300C\u9001\u4FE1\u3057\u3066\u53D6\u308A\u8FBC\u3080\u300D\u3092\u62BC\u3057\u3066\u304F\u3060\u3055\u3044",
    "\u4E0D\u652F\u6301\u7684 Hiroba \u5BFC\u51FA\u6587\u4EF6\u7248\u672C": "\u3053\u306E\u30D0\u30FC\u30B8\u30E7\u30F3\u306E\u30D5\u30A1\u30A4\u30EB\u306B\u306F\u5BFE\u5FDC\u3057\u3066\u3044\u307E\u305B\u3093",
    "\u5BFC\u51FA\u6587\u4EF6\u7F3A\u5C11\u6709\u6548\u7684\u592A\u9F13\u756A": "\u30D5\u30A1\u30A4\u30EB\u306B\u6B63\u3057\u3044\u592A\u9F13\u756A\u304C\u3042\u308A\u307E\u305B\u3093",
    "\u6210\u7EE9\u91C7\u96C6\u4E0D\u5B8C\u6574\uFF0C\u8BF7\u5728 Hiroba \u91CD\u65B0\u5BFC\u51FA": "\u6210\u7E3E\u304C\u4E00\u90E8\u6B20\u3051\u3066\u3044\u307E\u3059\u3002\u30C9\u30F3\u3060\u30FC\u3072\u308D\u3070\u3067\u518D\u5EA6\u66F8\u304D\u51FA\u3057\u3066\u304F\u3060\u3055\u3044",
    "\u5BFC\u51FA\u65F6\u95F4\u65E0\u6548\uFF0C\u8BF7\u68C0\u67E5\u8BBE\u5907\u65F6\u95F4\u5E76\u91CD\u65B0\u5BFC\u51FA": "\u7AEF\u672B\u306E\u65E5\u6642\u3092\u78BA\u8A8D\u3057\u3066\u304B\u3089\u3001\u3082\u3046\u4E00\u5EA6\u66F8\u304D\u51FA\u3057\u3066\u304F\u3060\u3055\u3044",
    "\u5BFC\u51FA\u8303\u56F4\u65E0\u6548\uFF0C\u8BF7\u91CD\u65B0\u5BFC\u51FA": "\u5BFE\u8C61\u306E\u7BC4\u56F2\u304C\u7121\u52B9\u3067\u3059\u3002\u3082\u3046\u4E00\u5EA6\u66F8\u304D\u51FA\u3057\u3066\u304F\u3060\u3055\u3044",
    "\u8BF7\u5148\u5207\u6362\u5230\u5BF9\u5E94\u7684 Hiroba \u7ED1\u5B9A\u8D26\u53F7": "\u8A72\u5F53\u3059\u308B\u30C9\u30F3\u3060\u30FC\u3072\u308D\u3070\u306E\u30A2\u30AB\u30A6\u30F3\u30C8\u306B\u5207\u308A\u66FF\u3048\u3066\u304F\u3060\u3055\u3044"
  };
  function hirobaMessage(value, locale, fallback) {
    const message = String(value || "").trim();
    if (locale !== "ja") return message || fallback;
    if (Object.hasOwn(japanese, message)) return japanese[message];
    const mismatch = /^导出太鼓番 (\d+) 与当前账号 (\d+) 不一致$/.exec(message);
    if (mismatch) return `\u30D5\u30A1\u30A4\u30EB\u306E\u592A\u9F13\u756A\uFF08${mismatch[1]}\uFF09\u3068\u73FE\u5728\u306E\u592A\u9F13\u756A\uFF08${mismatch[2]}\uFF09\u304C\u4E00\u81F4\u3057\u307E\u305B\u3093`;
    const chart = /^谱面 (\d+\/\d+) 详情不完整$/.exec(message);
    if (chart) return `\u8B5C\u9762 ${chart[1]} \u306E\u8A73\u7D30\u304C\u4E0D\u8DB3\u3057\u3066\u3044\u307E\u3059`;
    const crown2 = /^歌曲分类 (\d+) 的王冠缺少谱面链接（(.{1,100}?)），/.exec(message);
    if (crown2) return `\u30B8\u30E3\u30F3\u30EB ${crown2[1]} \u306E\u738B\u51A0\u306B\u8B5C\u9762\u30EA\u30F3\u30AF\u304C\u3042\u308A\u307E\u305B\u3093\uFF08${crown2[2]}\uFF09\u3002\u30B9\u30AF\u30EA\u30D7\u30C8\u3092\u66F4\u65B0\u3057\u3001\u76F4\u3089\u306A\u3044\u5834\u5408\u306F\u3053\u306E\u30D5\u30A1\u30A4\u30EB\u540D\u3092\u304A\u77E5\u3089\u305B\u304F\u3060\u3055\u3044`;
    const read = /^页面读取失败（(\d+)）$/.exec(message);
    if (read) return `\u30DA\u30FC\u30B8\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\uFF08${read[1]}\uFF09`;
    return /[ぁ-ヿ]/.test(message) ? message : fallback;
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
  function sendHirobaToViewer(payload, done, source = window, locale = "zh") {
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
      popup = source.open(`${VIEWER_ORIGIN}${locale === "ja" ? "/ja" : ""}/account/hiroba-import?channel=${channel}`, "_blank");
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

  // lib/hiroba-export/messages.mjs
  var labels = {
    zh: {
      title: "\u5BFC\u51FA Hiroba \u6210\u7EE9",
      toggle: "\u65E5\u672C\u8A9E",
      expand: "\u5C55\u5F00 Hiroba \u5BFC\u5165\u9762\u677F",
      collapse: "\u6536\u8D77\u9762\u677F",
      scope: "\u8303\u56F4",
      levels: "\u5BFC\u51FA\u8303\u56F4",
      oni: "\u9B3C\uFF0F\u91CC\u9B3C",
      all: "\u5168\u90E8\u96BE\u5EA6",
      start: "\u8BFB\u53D6\u6210\u7EE9",
      cancel: "\u53D6\u6D88",
      send: "\u53D1\u9001\u5E76\u5BFC\u5165",
      download: "\u4E0B\u8F7D JSON",
      progress: "\u6210\u7EE9\u8BFB\u53D6\u8FDB\u5EA6",
      note: "\u540C\u65F6\u8BFB\u53D6\u6635\u79F0\u3001\u79F0\u53F7\u548C\u6BB5\u4F4D\u724C\u3002\u8BF7\u4FDD\u6301\u5F53\u524D\u5361\u7247\u4E0D\u53D8\u3002\u5BC6\u7801\u548C\u767B\u5F55\u51ED\u636E\u4E0D\u4F1A\u5BFC\u51FA\u3002",
      viewer: "\u524D\u5F80 Viewer \u5BFC\u5165\u6210\u7EE9",
      guide: "\u624B\u673A\u5B89\u88C5\u4E0E\u4F7F\u7528\u6559\u7A0B",
      idle: () => "\u767B\u5F55\u5E76\u9009\u62E9\u5361\u7247\u540E\uFF0C\u70B9\u51FB\u8BFB\u53D6\u6210\u7EE9\u3002",
      reading: () => "\u6B63\u5728\u8BFB\u53D6\u5F53\u524D\u5361\u7247\u2026",
      genre: (id, n) => `\u592A\u9F13\u756A ${id} \xB7 \u6B4C\u66F2\u5206\u7C7B ${n}/8`,
      charts: (id, n, total) => `\u592A\u9F13\u756A ${id} \xB7 \u5DF2\u8BFB\u53D6 ${n}/${total} \u5F20\u8C31\u9762`,
      ready: (id, n) => `\u592A\u9F13\u756A ${id} \xB7 ${n} \u5F20\u8C31\u9762\u5DF2\u8BFB\u53D6\uFF0C\u53EF\u4EE5\u53D1\u9001\u5E76\u5BFC\u5165\u3002`,
      cancelled: () => "\u5DF2\u53D6\u6D88\uFF0C\u672C\u6B21\u672A\u751F\u6210\u5BFC\u51FA\u6587\u4EF6\u3002",
      failed: (msg) => `${msg || "\u8BFB\u53D6\u5931\u8D25"}\u3002\u672C\u6B21\u672A\u751F\u6210\u5BFC\u51FA\u6587\u4EF6\u3002`,
      sending: () => "\u5DF2\u6253\u5F00 Viewer\uFF0C\u8BF7\u5728\u65B0\u7A97\u53E3\u767B\u5F55\u5E76\u7B49\u5F85\u5BFC\u5165\u5B8C\u6210\u3002",
      success: (id, r = {}) => `\u592A\u9F13\u756A ${id} \xB7 \u5BFC\u5165\u5B8C\u6210\uFF1A\u65B0\u589E ${r.created || 0}\uFF0C\u66F4\u65B0 ${r.updated || 0}\uFF0C\u65E0\u53D8\u5316 ${r.unchanged || 0}\uFF0C\u4FDD\u7559\u9501\u5B9A ${r.locked || 0}\uFF0C\u8DF3\u8FC7 ${r.skipped || 0}\u3002`,
      unsent: (msg) => `\u53D1\u9001\u672A\u5B8C\u6210\uFF1A${msg || "\u8BF7\u5728 Viewer \u68C0\u67E5\u5F53\u524D\u7ED1\u5B9A\u540E\u91CD\u8BD5"}\u3002\u6210\u7EE9\u4ECD\u53EF\u4E0B\u8F7D\u3002`
    },
    ja: {
      title: "Hiroba \u6210\u7E3E\u306E\u53D6\u308A\u8FBC\u307F",
      toggle: "\u4E2D\u6587",
      expand: "Hiroba \u306E\u53D6\u308A\u8FBC\u307F\u3092\u958B\u304F",
      collapse: "\u30D1\u30CD\u30EB\u3092\u9589\u3058\u308B",
      scope: "\u5BFE\u8C61",
      levels: "\u5BFE\u8C61\u306E\u96E3\u6613\u5EA6",
      oni: "\u304A\u306B\uFF0F\u304A\u306B\u88CF",
      all: "\u5168\u96E3\u6613\u5EA6",
      start: "\u6210\u7E3E\u3092\u8AAD\u307F\u8FBC\u3080",
      cancel: "\u4E2D\u6B62",
      send: "\u9001\u4FE1\u3057\u3066\u53D6\u308A\u8FBC\u3080",
      download: "JSON \u3092\u4FDD\u5B58",
      progress: "\u6210\u7E3E\u306E\u8AAD\u307F\u8FBC\u307F\u72B6\u6CC1",
      note: "\u540D\u524D\u30FB\u79F0\u53F7\u30FB\u6BB5\u4F4D\u3082\u8AAD\u307F\u8FBC\u307F\u307E\u3059\u3002\u9014\u4E2D\u3067\u30AB\u30FC\u30C9\u3092\u5909\u66F4\u3057\u306A\u3044\u3067\u304F\u3060\u3055\u3044\u3002\u30D1\u30B9\u30EF\u30FC\u30C9\u3084\u30ED\u30B0\u30A4\u30F3\u60C5\u5831\u306F\u542B\u307E\u308C\u307E\u305B\u3093\u3002",
      viewer: "Viewer \u3067\u6210\u7E3E\u3092\u53D6\u308A\u8FBC\u3080",
      guide: "\u30B9\u30DE\u30FC\u30C8\u30D5\u30A9\u30F3\u3067\u306E\u8A2D\u5B9A\u30FB\u4F7F\u3044\u65B9",
      idle: () => "\u30ED\u30B0\u30A4\u30F3\u3057\u3066\u30AB\u30FC\u30C9\u3092\u9078\u3073\u3001\u300C\u6210\u7E3E\u3092\u8AAD\u307F\u8FBC\u3080\u300D\u3092\u62BC\u3057\u3066\u304F\u3060\u3055\u3044\u3002",
      reading: () => "\u30AB\u30FC\u30C9\u3092\u78BA\u8A8D\u3057\u3066\u3044\u307E\u3059\u2026",
      genre: (id, n) => `\u592A\u9F13\u756A ${id} \xB7 \u30B8\u30E3\u30F3\u30EB ${n}/8`,
      charts: (id, n, total) => `\u592A\u9F13\u756A ${id} \xB7 ${n}/${total} \u8B5C\u9762\u3092\u8AAD\u307F\u8FBC\u307F\u4E2D`,
      ready: (id, n) => `\u592A\u9F13\u756A ${id} \xB7 ${n} \u8B5C\u9762\u3092\u8AAD\u307F\u8FBC\u307F\u307E\u3057\u305F\u3002\u9001\u4FE1\u3067\u304D\u307E\u3059\u3002`,
      cancelled: () => "\u8AAD\u307F\u8FBC\u307F\u3092\u4E2D\u6B62\u3057\u307E\u3057\u305F\u3002\u30D5\u30A1\u30A4\u30EB\u306F\u4F5C\u6210\u3055\u308C\u3066\u3044\u307E\u305B\u3093\u3002",
      failed: (msg) => `${hirobaMessage(msg, "ja", "\u8AAD\u307F\u8FBC\u307F\u306B\u5931\u6557\u3057\u307E\u3057\u305F")}\u3002\u30D5\u30A1\u30A4\u30EB\u306F\u4F5C\u6210\u3055\u308C\u3066\u3044\u307E\u305B\u3093\u3002`,
      sending: () => "\u65B0\u3057\u3044\u30BF\u30D6\u3067 Viewer \u306B\u30ED\u30B0\u30A4\u30F3\u3057\u3001\u53D6\u308A\u8FBC\u307F\u304C\u7D42\u308F\u308B\u307E\u3067\u304A\u5F85\u3061\u304F\u3060\u3055\u3044\u3002",
      success: (id, r = {}) => `\u592A\u9F13\u756A ${id} \xB7 \u53D6\u308A\u8FBC\u307F\u5B8C\u4E86\u3002\u8FFD\u52A0 ${r.created || 0}\u3001\u66F4\u65B0 ${r.updated || 0}\u3001\u5909\u66F4\u306A\u3057 ${r.unchanged || 0}\u3001\u30ED\u30C3\u30AF\u4FDD\u6301 ${r.locked || 0}\u3001\u30B9\u30AD\u30C3\u30D7 ${r.skipped || 0}\u3002`,
      unsent: (msg) => `\u9001\u4FE1\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002${hirobaMessage(msg, "ja", "Viewer \u3067\u9023\u643A\u4E2D\u306E\u30A2\u30AB\u30A6\u30F3\u30C8\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044").replace(/。$/, "")}\u3002JSON \u306F\u4FDD\u5B58\u3067\u304D\u307E\u3059\u3002`
    }
  };
  function panelLanguage(panel) {
    let locale = /^ja(?:-|$)/i.test(navigator.language) ? "ja" : "zh";
    const toggle = panel.querySelector("[data-toggle]");
    const fold = panel.querySelector("[data-fold]");
    const body = panel.getElementById("panel-body");
    fold.addEventListener("click", () => {
      body.hidden = !body.hidden;
      panel.host.toggleAttribute("data-small", body.hidden);
      render();
    });
    const status = panel.querySelector('[role="status"]');
    let current = ["idle"];
    function show(key, ...args) {
      current = [key, ...args];
      status.textContent = labels[locale][key](...args);
    }
    function render() {
      const copy = labels[locale];
      const section = panel.querySelector("section");
      section.lang = locale;
      fold.textContent = body.hidden ? "Hiroba \uFF0B" : "\u2212";
      fold.setAttribute("aria-expanded", String(!body.hidden));
      fold.setAttribute("aria-label", body.hidden ? copy.expand : copy.collapse);
      section.setAttribute("aria-label", copy.title);
      toggle.lang = locale === "ja" ? "zh" : "ja";
      for (const element of panel.querySelectorAll("[data-label]")) element.textContent = copy[element.dataset.label];
      panel.querySelector("select").setAttribute("aria-label", copy.levels);
      panel.querySelector("progress").setAttribute("aria-label", copy.progress);
      for (const link of panel.querySelectorAll("[data-path]"))
        link.href = VIEWER_ORIGIN + (locale === "ja" ? "/ja" : "") + link.dataset.path;
      show(...current);
    }
    toggle.addEventListener("click", () => {
      locale = locale === "zh" ? "ja" : "zh";
      render();
    });
    render();
    return { show, get locale() {
      return locale;
    } };
  }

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

  // lib/hiroba-export/entry.mjs
  if (window.top === window.self && !document.getElementById("sakura-hiroba-export")) {
    const host = document.createElement("div");
    host.id = "sakura-hiroba-export";
    document.body.append(host);
    const panel = host.attachShadow({ mode: "open" });
    panel.innerHTML = `<style>
    :host{position:fixed;right:14px;bottom:14px;z-index:2147483000;width:min(310px,calc(100vw - 28px));color:#292d34;font:14px/1.6 system-ui,sans-serif}
    section{box-sizing:border-box;max-height:calc(100vh - 65px);max-height:calc(100dvh - 65px);overflow:auto;overscroll-behavior:contain;background:#fff;border:1px solid #dadde2;border-top:4px solid #d64d42;border-radius:12px;padding:16px;box-shadow:0 6px 28px #0002}
    header{display:flex;gap:8px;align-items:center;justify-content:space-between;}h2{font-size:16px;line-height:1.4;margin:0}header button{white-space:nowrap;font-size:12px;min-width:44px;min-height:44px;padding:6px 8px}label{display:flex;align-items:center;gap:10px}select,button{font:inherit;border:1px solid #bbc0c7;border-radius:6px;padding:6px 10px;background:#fff;color:inherit}
    [data-fold]{font-size:18px;line-height:1}h2{flex:1}#panel-body{margin-top:10px}
    :host([data-small]){width:auto}:host([data-small]) section{padding:4px 8px}
    :host([data-small]) h2,:host([data-small]) [data-toggle]{display:none}
    button{cursor:pointer;min-height:44px}button:disabled{opacity:.5;cursor:default}button:focus-visible,select:focus-visible,a:focus-visible{outline:3px solid #2379b8;outline-offset:3px}
    .actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.primary{background:#b33a31;color:white;border-color:#b33a31}p{margin:10px 0 0;overflow-wrap:anywhere}
    a{color:#176398}.note{font-size:12px;color:#626972}progress{width:100%;height:10px;margin-top:10px}.hide{display:none}
  </style><section>
    <header><h2 data-label="title"></h2><button data-toggle data-label="toggle"></button><button data-fold aria-controls="panel-body" aria-expanded="true">\u2212</button></header>
    <div id="panel-body">
    <label><span data-label="scope"></span><select><option value="oni" data-label="oni"></option><option value="all" data-label="all"></option></select></label>
    <div class="actions">
      <button class="primary" data-start data-label="start"></button><button data-cancel data-label="cancel" disabled></button>
      <button class="primary" data-send data-label="send" disabled></button><button data-download data-label="download" disabled></button>
    </div>
    <progress value="0" max="1"></progress><p role="status" aria-live="polite"></p>
    <p class="note" data-label="note"></p>
    <p><a data-path="/account/songs" data-label="viewer" target="_blank" rel="noopener noreferrer"></a></p>
    <p><a data-path="/docs/hiroba-import" data-label="guide" target="_blank" rel="noopener noreferrer"></a></p>
    </div>
  </section>`;
    const language = panelLanguage(panel);
    const { show } = language;
    const start = panel.querySelector("[data-start]"), cancel = panel.querySelector("[data-cancel]");
    const download = panel.querySelector("[data-download]"), select = panel.querySelector("select");
    const send = panel.querySelector("[data-send]");
    const progress = panel.querySelector("progress");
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
        show("reading");
        const user = profile(await read("/mypage_top.php"));
        user.art = await readProfileArt(user, controller.signal);
        const tasks = /* @__PURE__ */ new Map();
        for (let genre = 1; genre <= 8; genre++) {
          show("genre", user.taikoNo, genre);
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
            show("charts", user.taikoNo, songs.length, queue.length);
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
        show("ready", user.taikoNo, songs.length);
        download.disabled = send.disabled = false;
      } catch (error) {
        const aborted = controller.signal.reason === "user";
        controller.abort();
        output = void 0;
        show(aborted ? "cancelled" : "failed", error.message);
      } finally {
        start.disabled = select.disabled = false;
        cancel.disabled = true;
      }
    });
    cancel.addEventListener("click", () => controller?.abort("user"));
    send.addEventListener("click", () => {
      if (!output) return;
      start.disabled = select.disabled = send.disabled = true;
      show("sending");
      const finish = (result) => {
        start.disabled = select.disabled = send.disabled = false;
        if (result.ok) show("success", output.taikoNo, result.result);
        else show("unsent", result.message);
      };
      try {
        sendHirobaToViewer(output, finish, window, language.locale);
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
