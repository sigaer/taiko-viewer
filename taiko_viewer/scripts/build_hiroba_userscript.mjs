import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const header = `// ==UserScript==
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
// ==/UserScript==`;
const result = await build({ absWorkingDir: root, entryPoints: ['lib/hiroba-export/entry.mjs'], bundle: true,
  format: 'iife', target: ['chrome100', 'firefox100'], write: false, banner: { js: header } });
const path = new URL('../public/userscripts/hiroba-export.user.js', import.meta.url);
const content = result.outputFiles[0].text;
if (process.argv.includes('--check')) {
  if (await readFile(path, 'utf8') !== content) throw Error('Userscript needs regeneration');
} else {
  await mkdir(new URL('../public/userscripts/', import.meta.url), { recursive: true });
  await writeFile(path, content);
}
