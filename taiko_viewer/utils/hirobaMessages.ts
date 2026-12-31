// These messages cross the userscript / Viewer boundary and also appear when
// opening an older export. Keep them independent of Nuxt and the page locale.
const japanese: Record<string, string> = {
  '成绩页面不完整，请重新读取': '成績ページが不完全です。もう一度読み込んでください',
  '请先在 Hiroba 登录并选择自己的卡片': 'ドンだーひろばにログインして自分のカードを選んでください',
  'Hiroba 卡片已切换，请重新导出': 'カードが切り替わりました。もう一度読み込んでください',
  '歌曲列表不完整，请重新读取': '楽曲リストが不完全です。もう一度読み込んでください',
  '歌曲列表的谱面标识无效': '楽曲リストの譜面 ID が無効です',
  '歌曲列表缺少王冠信息': '楽曲リストに王冠の情報がありません',
  '歌曲列表为空或登录已失效，请重新登录后导出': '楽曲リストが空か、ログインの有効期限が切れました。再度ログインしてください',
  '成绩数字格式无法识别': '成績の数値を読み取れません',
  '成绩数字无效': '成績の数値が無効です',
  '登录已失效或页面发生跳转': 'ログインの有効期限が切れたか、ページが移動しました',
  '谱面数量异常，请重新登录后重试': '譜面数に問題があります。ログインし直してください',
  '卡片已切换，本次未生成导出文件，请重新读取': 'カードが切り替わりました。もう一度読み込んでください',
  '成绩采集不完整，请重新读取': '成績が一部欠けています。もう一度読み込んでください',
  '成绩数据超过 10 MiB': '成績データが 10 MiB を超えています',
  '请重新读取 Hiroba 成绩': 'ドンだーひろばの成績をもう一度読み込んでください',
  '请允许打开 Viewer 窗口，再点击发送；也可以下载 JSON 导入': 'ポップアップを許可して再送するか、JSON を保存して取り込んでください',
  'Viewer 窗口已关闭，可重新发送或下载 JSON': 'Viewer のタブが閉じました。再送するか JSON を保存してください',
  '等待 Viewer 超时，可重新发送或下载 JSON': 'Viewer の応答がありません。再送するか JSON を保存してください',
  '发送已取消': '送信をキャンセルしました',
  '请在 Hiroba 脚本中点击「发送并导入」': 'ドンだーひろばで「送信して取り込む」を押してください',
  '不支持的 Hiroba 导出文件版本': 'このバージョンのファイルには対応していません',
  '导出文件缺少有效的太鼓番': 'ファイルに正しい太鼓番がありません',
  '成绩采集不完整，请在 Hiroba 重新导出': '成績が一部欠けています。ドンだーひろばで再度書き出してください',
  '导出时间无效，请检查设备时间并重新导出': '端末の日時を確認してから、もう一度書き出してください',
  '导出范围无效，请重新导出': '対象の範囲が無効です。もう一度書き出してください',
  '请先切换到对应的 Hiroba 绑定账号': '該当するドンだーひろばのアカウントに切り替えてください'
};

export function hirobaMessage(value: unknown, locale: string, fallback: string): string {
  const message = String(value || '').trim();
  if (locale !== 'ja') return message || fallback;
  if (Object.hasOwn(japanese, message)) return japanese[message];
  const mismatch = /^导出太鼓番 (\d+) 与当前账号 (\d+) 不一致$/.exec(message);
  if (mismatch) return `ファイルの太鼓番（${mismatch[1]}）と現在の太鼓番（${mismatch[2]}）が一致しません`;
  const chart = /^谱面 (\d+\/\d+) 详情不完整$/.exec(message);
  if (chart) return `譜面 ${chart[1]} の詳細が不足しています`;
  const crown = /^歌曲分类 (\d+) 的王冠缺少谱面链接（(.{1,100}?)），/.exec(message);
  if (crown) return `ジャンル ${crown[1]} の王冠に譜面リンクがありません（${crown[2]}）。スクリプトを更新し、直らない場合はこのファイル名をお知らせください`;
  const read = /^页面读取失败（(\d+)）$/.exec(message);
  if (read) return `ページを読み込めませんでした（${read[1]}）`;
  return /[ぁ-ヿ]/.test(message) ? message : fallback;
}
