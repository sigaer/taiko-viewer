import { readProfileArt } from './profile-art.mjs';
import { profile, list, detail, exportFile } from './parser.mjs';
import { sendHirobaToViewer } from '../../utils/hirobaBrowserTransfer';

if (window.top === window.self && !document.getElementById('sakura-hiroba-export')) {
  const host = document.createElement('div');
  host.id = 'sakura-hiroba-export';
  document.body.append(host);
  const panel = host.attachShadow({ mode: 'open' });
  panel.innerHTML = `<style>
    :host{position:fixed;right:14px;bottom:14px;z-index:2147483000;width:min(310px,calc(100vw - 28px));color:#292d34;font:14px/1.6 system-ui,sans-serif}
    section{background:#fff;border:1px solid #dadde2;border-top:4px solid #d64d42;border-radius:12px;padding:16px;box-shadow:0 6px 28px #0002}
    h2{font-size:17px;margin:0 0 10px}label{display:flex;align-items:center;gap:10px}select,button{font:inherit;border:1px solid #bbc0c7;border-radius:6px;padding:6px 10px;background:#fff;color:inherit}
    button{cursor:pointer}button:disabled{opacity:.5;cursor:default}button:focus-visible,select:focus-visible,a:focus-visible{outline:3px solid #2379b8;outline-offset:3px}
    .actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.primary{background:#d64d42;color:white;border-color:#d64d42}p{margin:10px 0 0;overflow-wrap:anywhere}
    a{color:#176398}.note{font-size:12px;color:#626972}progress{width:100%;height:10px;margin-top:10px}.hide{display:none}
  </style><section aria-label="Hiroba 成绩导出"><h2>导出 Hiroba 成绩</h2>
    <label>范围<select aria-label="导出范围"><option value="oni">鬼／里鬼</option><option value="all">全部难度</option></select></label>
    <div class="actions"><button class="primary" data-start>读取成绩</button><button data-cancel disabled>取消</button><button class="primary" data-send disabled>发送并导入</button><button data-download disabled>下载 JSON</button></div>
    <progress value="0" max="1" aria-label="成绩读取进度"></progress><p role="status" aria-live="polite">登录并选择卡片后，点击读取成绩。</p>
    <p class="note">同时读取昵称、称号和段位牌。请保持当前卡片不变。密码和登录凭据不会导出。</p>
    <p><a href="https://viewer.sakura-bot.cn/account/songs" target="_blank" rel="noopener noreferrer">前往 Viewer 导入成绩</a></p>
    <p><a href="https://viewer.sakura-bot.cn/docs/hiroba-import" target="_blank" rel="noopener noreferrer">手机安装与使用教程</a></p>
  </section>`;
  const start = panel.querySelector('[data-start]'), cancel = panel.querySelector('[data-cancel]');
  const download = panel.querySelector('[data-download]'), select = panel.querySelector('select');
  const send = panel.querySelector('[data-send]');
  const status = panel.querySelector('[role="status"]'), progress = panel.querySelector('progress');
  let controller, output;
  const sleep = ms => new Promise((resolve, reject) => {
    const signal = controller.signal;
    if (signal.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const abort = () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
  async function read(path, params = {}) {
    const url = new URL(path, location.origin);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch(url, { credentials: 'same-origin', redirect: 'error', signal: controller.signal });
        if (!response.ok) throw Error(`页面读取失败（${response.status}）`);
        const result = new URL(response.url);
        if (result.origin !== location.origin || result.pathname !== url.pathname
            || [...url.searchParams].some(([k, v]) => result.searchParams.get(k) !== v)) throw Error('登录已失效或页面发生跳转');
        return await response.text();
      } catch (error) {
        if (controller.signal.aborted || attempt === 1) throw error;
        await sleep(1200);
      }
    }
  }
  start.addEventListener('click', async () => {
    controller = new AbortController(); output = undefined;
    start.disabled = select.disabled = true; cancel.disabled = false; download.disabled = send.disabled = true;
    progress.value = 0; progress.max = 1;
    const levels = select.value === 'all' ? [1, 2, 3, 4, 5] : [4, 5];
    try {
      status.textContent = '正在读取当前卡片…';
      const user = profile(await read('/mypage_top.php'));
      user.art = await readProfileArt(user, controller.signal);
      const tasks = new Map();
      for (let genre = 1; genre <= 8; genre++) {
        status.textContent = `太鼓番 ${user.taikoNo} · 歌曲分类 ${genre}/8`;
        for (const task of list(await read('/score_list.php', { genre }), genre, levels, user.taikoNo))
          tasks.set(`${task.song}:${task.level}`, task);
        await sleep(350);
      }
      if (tasks.size > 20000) throw Error('谱面数量异常，请重新登录后重试');
      const queue = [...tasks.values()], songs = [];
      progress.max = Math.max(queue.length, 1);
      // Two workers with a pause keep requests modest even for a full collection.
      let index = 0;
      async function worker() {
        while (index < queue.length) {
          const task = queue[index++];
          const row = detail(await read('/score_detail.php', { song_no: task.song, level: task.level }), task, user.taikoNo);
          songs.push(row); progress.value = songs.length;
          status.textContent = `太鼓番 ${user.taikoNo} · 已读取 ${songs.length}/${queue.length} 张谱面`;
          await sleep(350);
        }
      }
      async function runWorker() {
        try { await worker(); } catch (error) { controller.abort(error); throw error; }
      }
      const results = await Promise.allSettled([runWorker(), runWorker()]);
      const failed = results.find(result => result.status === 'rejected');
      if (failed) throw failed.reason;
      if (profile(await read('/mypage_top.php')).taikoNo !== user.taikoNo) throw Error('卡片已切换，本次未生成导出文件，请重新读取');
      if (songs.length !== queue.length) throw Error('成绩采集不完整，请重新读取');
      songs.sort((a, b) => a.song_no - b.song_no || a.level - b.level);
      output = exportFile(user, levels, songs);
      progress.value = progress.max;
      status.textContent = `太鼓番 ${user.taikoNo} · ${songs.length} 张谱面已读取，可以发送并导入。`;
      download.disabled = send.disabled = false;
    } catch (error) {
      const aborted = controller.signal.reason === 'user';
      controller.abort(); output = undefined;
      status.textContent = aborted ? '已取消，本次未生成导出文件。' : `${error.message || '读取失败'}。本次未生成导出文件。`;
    } finally {
      start.disabled = select.disabled = false; cancel.disabled = true;
    }
  });
  cancel.addEventListener('click', () => controller?.abort('user'));
  send.addEventListener('click', () => {
    if (!output) return;
    start.disabled = select.disabled = send.disabled = true;
    status.textContent = '已打开 Viewer，请在新窗口登录并等待导入完成。';
    const finish = result => {
      start.disabled = select.disabled = send.disabled = false;
      status.textContent = result.ok
        ? `太鼓番 ${output.taikoNo} · 导入完成：新增 ${result.result?.created || 0}，更新 ${result.result?.updated || 0}，无变化 ${result.result?.unchanged || 0}，保留锁定 ${result.result?.locked || 0}，跳过 ${result.result?.skipped || 0}。`
        : `发送未完成：${result.message || '请在 Viewer 检查当前绑定后重试'}。成绩仍可下载。`;
    };
    try { sendHirobaToViewer(output, finish); }
    catch (error) { finish({ ok: false, message: error.message }); }
  });
  download.addEventListener('click', () => {
    if (!output) return;
    const blob = new Blob([JSON.stringify(output, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = `hiroba-${output.taikoNo}-${output.exportedAt.replace(/[:.]/g, '-')}.json`;
    a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
  });
}
