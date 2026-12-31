import { hirobaMessage } from '../../utils/hirobaMessages.ts';
import { VIEWER_ORIGIN } from '../../utils/hirobaBrowserTransfer.ts';

const labels = {
  zh: {
    title: '导出 Hiroba 成绩', toggle: '日本語', expand: '展开 Hiroba 导入面板', collapse: '收起面板', scope: '范围', levels: '导出范围', oni: '鬼／里鬼', all: '全部难度',
    start: '读取成绩', cancel: '取消', send: '发送并导入', download: '下载 JSON', progress: '成绩读取进度',
    note: '同时读取昵称、称号和段位牌。请保持当前卡片不变。密码和登录凭据不会导出。',
    viewer: '前往 Viewer 导入成绩', guide: '手机安装与使用教程',
    idle: () => '登录并选择卡片后，点击读取成绩。',
    reading: () => '正在读取当前卡片…',
    genre: (id, n) => `太鼓番 ${id} · 歌曲分类 ${n}/8`,
    charts: (id, n, total) => `太鼓番 ${id} · 已读取 ${n}/${total} 张谱面`,
    ready: (id, n) => `太鼓番 ${id} · ${n} 张谱面已读取，可以发送并导入。`,
    cancelled: () => '已取消，本次未生成导出文件。',
    failed: msg => `${msg || '读取失败'}。本次未生成导出文件。`,
    sending: () => '已打开 Viewer，请在新窗口登录并等待导入完成。',
    success: (id, r = {}) => `太鼓番 ${id} · 导入完成：新增 ${r.created || 0}，更新 ${r.updated || 0}，无变化 ${r.unchanged || 0}，保留锁定 ${r.locked || 0}，跳过 ${r.skipped || 0}。`,
    unsent: msg => `发送未完成：${msg || '请在 Viewer 检查当前绑定后重试'}。成绩仍可下载。`
  },
  ja: {
    title: 'Hiroba 成績の取り込み', toggle: '中文', expand: 'Hiroba の取り込みを開く', collapse: 'パネルを閉じる', scope: '対象', levels: '対象の難易度', oni: 'おに／おに裏', all: '全難易度',
    start: '成績を読み込む', cancel: '中止', send: '送信して取り込む', download: 'JSON を保存', progress: '成績の読み込み状況',
    note: '名前・称号・段位も読み込みます。途中でカードを変更しないでください。パスワードやログイン情報は含まれません。',
    viewer: 'Viewer で成績を取り込む', guide: 'スマートフォンでの設定・使い方',
    idle: () => 'ログインしてカードを選び、「成績を読み込む」を押してください。',
    reading: () => 'カードを確認しています…',
    genre: (id, n) => `太鼓番 ${id} · ジャンル ${n}/8`,
    charts: (id, n, total) => `太鼓番 ${id} · ${n}/${total} 譜面を読み込み中`,
    ready: (id, n) => `太鼓番 ${id} · ${n} 譜面を読み込みました。送信できます。`,
    cancelled: () => '読み込みを中止しました。ファイルは作成されていません。',
    failed: msg => `${hirobaMessage(msg, 'ja', '読み込みに失敗しました')}。ファイルは作成されていません。`,
    sending: () => '新しいタブで Viewer にログインし、取り込みが終わるまでお待ちください。',
    success: (id, r = {}) => `太鼓番 ${id} · 取り込み完了。追加 ${r.created || 0}、更新 ${r.updated || 0}、変更なし ${r.unchanged || 0}、ロック保持 ${r.locked || 0}、スキップ ${r.skipped || 0}。`,
    unsent: msg => `送信できませんでした。${hirobaMessage(msg, 'ja', 'Viewer で連携中のアカウントを確認してください').replace(/。$/, '')}。JSON は保存できます。`
  }
};

/** No stored state. Language changes preserve the last result and the current card. */
export function panelLanguage(panel) {
  let locale = /^ja(?:-|$)/i.test(navigator.language) ? 'ja' : 'zh';
  const toggle = panel.querySelector('[data-toggle]');
  const fold = panel.querySelector('[data-fold]');
  const body = panel.getElementById('panel-body');
  fold.addEventListener('click', () => {
    body.hidden = !body.hidden;
    panel.host.toggleAttribute('data-small', body.hidden);
    render();
  });
  const status = panel.querySelector('[role="status"]');
  let current = ['idle'];
  function show(key, ...args) {
    current = [key, ...args];
    status.textContent = labels[locale][key](...args);
  }
  function render() {
    const copy = labels[locale];
    const section = panel.querySelector('section');
    section.lang = locale;
    fold.textContent = body.hidden ? 'Hiroba ＋' : '−';
    fold.setAttribute('aria-expanded', String(!body.hidden));
    fold.setAttribute('aria-label', body.hidden ? copy.expand : copy.collapse);
    section.setAttribute('aria-label', copy.title);
    toggle.lang = locale === 'ja' ? 'zh' : 'ja';
    for (const element of panel.querySelectorAll('[data-label]')) element.textContent = copy[element.dataset.label];
    panel.querySelector('select').setAttribute('aria-label', copy.levels);
    panel.querySelector('progress').setAttribute('aria-label', copy.progress);
    for (const link of panel.querySelectorAll('[data-path]'))
      link.href = VIEWER_ORIGIN + (locale === 'ja' ? '/ja' : '') + link.dataset.path;
    show(...current);
  }
  toggle.addEventListener('click', () => { locale = locale === 'zh' ? 'ja' : 'zh'; render(); });
  render();
  return { show, get locale() { return locale; } };
}
