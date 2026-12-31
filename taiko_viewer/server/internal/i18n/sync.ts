import type { PublicSyncLog } from '../account/sync.ts';

const details = new Map([
  ['部分成绩读取失败，原成绩已保留，请稍后重试。', '一部の成績を取得できませんでした。以前の成績は保持されています。時間をおいて再度お試しください。'],
  ['部分成绩读取失败，本次未写入成绩，请稍后重试。', '一部の成績を取得できなかったため、保存を中止しました。時間をおいて再度お試しください。'],
  ['Hiroba 拉取失败，请检查公开设置或已保存的登录凭据。', 'ドンだーひろばの成績を取得できませんでした。公開設定を確認するか、ブラウザーから成績を取り込んでください。'],
  ['拉取期间成绩已变化，已保留最新成绩。', '同期中に成績が更新されました。最新の成績を保持しています。'],
  ['未找到该鼓众 ID 的成绩，请确认绑定账号。', '成績が見つかりません。連携中の鼓衆 ID を確認してください。'],
  ['从鼓众广场拉取成绩失败，请稍后重试。', '鼓衆広場から成績を取得できませんでした。時間をおいて再度お試しください。'],
  ['同步服务暂不可用，请稍后重试。', '同期サービスを利用できません。時間をおいて再度お試しください。'],
  ['服务端分发失败', 'サーバーでの配信に失敗しました。']
]);
const labels = new Map([['菌菌控制台迁移', 'Kinoko の成績移行'], ['菌菌控制台完整历史迁移', 'Kinoko の履歴移行']]);
const variations: [RegExp, string][] = [
  [/^.+ 已刷新 userdata 与历史快照$/, '成績と履歴を更新しました。'],
  [/^已读取 (\d+) 条，新增 (\d+) 条，更新 (\d+) 条$/, '$1 件を読み込み、$2 件を追加、$3 件を更新しました。'],
  [/^已更新成绩，跳过 (\d+) 条异常时间记录$/, '成績を更新しました。日時が無効な $1 件をスキップしました。'],
  [/^已导入有效历史，跳过 (\d+) 条异常时间记录$/, '履歴を取り込みました。日時が無効な $1 件をスキップしました。'],
  [/^历史 (\d+) 条新增、(\d+) 条已存在，写入 (\d+) 个兼容快照$/, '新規履歴 $1 件、登録済み $2 件、スナップショット $3 件を保存しました。']
];

export function syncMessage(text: string, locale: string, ok: boolean) {
  if (locale !== 'ja') return text;
  if (details.has(text)) return details.get(text)!;
  for (const [pattern, message] of variations) if (pattern.test(text)) return text.replace(pattern, message);
  if (!/\p{Script=Han}/u.test(text) || /[ぁ-ヿ]/u.test(text)) return text;
  return ok ? '処理が完了しました。' : '同期できませんでした。時間をおいて再度お試しください。';
}

// Receipts stay in their original language. Only the HTTP response is localized.
export function syncLogForDisplay(log: PublicSyncLog | null, locale: string) {
  if (locale !== 'ja' || !log) return log;
  return { ...log, results: log.results.map(row => ({
    ...row, label: labels.get(row.label) ?? row.label, message: syncMessage(row.message, locale, row.ok)
  })) };
}
