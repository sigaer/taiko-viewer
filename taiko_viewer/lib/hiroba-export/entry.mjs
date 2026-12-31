import { panelLanguage } from './messages.mjs';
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
    section{box-sizing:border-box;max-height:calc(100vh - 65px);max-height:calc(100dvh - 65px);overflow:auto;overscroll-behavior:contain;background:#fff;border:1px solid #dadde2;border-top:4px solid #d64d42;border-radius:12px;padding:16px;box-shadow:0 6px 28px #0002}
    header{display:flex;gap:8px;align-items:center;justify-content:space-between;}h2{font-size:16px;line-height:1.4;margin:0}header button{white-space:nowrap;font-size:12px;min-width:44px;min-height:44px;padding:6px 8px}label{display:flex;align-items:center;gap:10px}select,button{font:inherit;border:1px solid #bbc0c7;border-radius:6px;padding:6px 10px;background:#fff;color:inherit}
    [data-fold]{font-size:18px;line-height:1}h2{flex:1}#panel-body{margin-top:10px}
    :host([data-small]){width:auto}:host([data-small]) section{padding:4px 8px}
    :host([data-small]) h2,:host([data-small]) [data-toggle]{display:none}
    button{cursor:pointer;min-height:44px}button:disabled{opacity:.5;cursor:default}button:focus-visible,select:focus-visible,a:focus-visible{outline:3px solid #2379b8;outline-offset:3px}
    .actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.primary{background:#b33a31;color:white;border-color:#b33a31}p{margin:10px 0 0;overflow-wrap:anywhere}
    a{color:#176398}.note{font-size:12px;color:#626972}progress{width:100%;height:10px;margin-top:10px}.hide{display:none}
  </style><section>
    <header><h2 data-label="title"></h2><button data-toggle data-label="toggle"></button><button data-fold aria-controls="panel-body" aria-expanded="true">−</button></header>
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
  const start = panel.querySelector('[data-start]'), cancel = panel.querySelector('[data-cancel]');
  const download = panel.querySelector('[data-download]'), select = panel.querySelector('select');
  const send = panel.querySelector('[data-send]');
  const progress = panel.querySelector('progress');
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
      show('reading');
      const user = profile(await read('/mypage_top.php'));
      user.art = await readProfileArt(user, controller.signal);
      const tasks = new Map();
      for (let genre = 1; genre <= 8; genre++) {
        show('genre', user.taikoNo, genre);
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
          show('charts', user.taikoNo, songs.length, queue.length);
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
      show('ready', user.taikoNo, songs.length);
      download.disabled = send.disabled = false;
    } catch (error) {
      const aborted = controller.signal.reason === 'user';
      controller.abort(); output = undefined;
      show(aborted ? 'cancelled' : 'failed', error.message);
    } finally {
      start.disabled = select.disabled = false; cancel.disabled = true;
    }
  });
  cancel.addEventListener('click', () => controller?.abort('user'));
  send.addEventListener('click', () => {
    if (!output) return;
    start.disabled = select.disabled = send.disabled = true;
    show('sending');
    const finish = result => {
      start.disabled = select.disabled = send.disabled = false;
      if (result.ok) show('success', output.taikoNo, result.result);
      else show('unsent', result.message);
    };
    try { sendHirobaToViewer(output, finish, window, language.locale); }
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
