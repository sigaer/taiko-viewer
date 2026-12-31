import ja from './errors.ja.json' with { type: 'json' };
import { hirobaMessage } from '../../../utils/hirobaMessages.ts';

const patterns: [RegExp, string][] = [
  [/^同步冷却中，请在 (\d+) 秒后重试$/, '次の同期まで $1 秒お待ちください'],
  [/^操作太快啦，请在 (\d+) 秒后再添加称号。$/, '$1 秒後に称号を追加してください'],
  [/^最多上传 (\d+) 张截图$/, '添付できるスクリーンショットは $1 枚までです'],
  [/^菌菌控制台请求失败（HTTP (\d+)）$/, 'Kinoko へのリクエストに失敗しました（HTTP $1）'],
  [/^([a-zA-Z0-9_]+) ?必须是非负整数$/, '$1 は 0 以上の整数で入力してください'],
  [/^([a-zA-Z0-9_]+) 选项格式无效$/, '$1 のオプション形式が無効です'],
  [/^良率不能超过100%（谱面物量 (\d+)）$/, '良の割合は 100% を超えられません（音符数 $1）'],
  [/^最多选择 (\d+) 个标签$/, '選べるタグは $1 件までです'],
  [/^提示内容最多 (\d+) 个字符$/, 'ヒントは $1 文字以内で入力してください'],
  [/^最多只能自定义 (\d+) 个称号$/, '選べる称号は $1 個までです'],
  [/^称号「(.{1,150})」不在可自定义范围内$/, '「$1」は選択できない称号です'],
  [/^称号名最多 (\d+) 个字符$/, '称号名は $1 文字以内で入力してください'],
  [/^标题至少需要 (\d+) 个字符$/, 'タイトルは $1 文字以上で入力してください'],
  [/^当日请求次数已达上限（(\d+)）$/, '本日のリクエスト上限（$1 回）に達しました'],
  [/^密钥默认账号（(\d+)）与当前绑定账号（(\d+)）不一致，已停止迁移$/, 'キーの既定アカウント（$1）と連携中のアカウント（$2）が異なるため移行を中止しました'],
  [/^以下歌曲 ID 不存在：([\d\s、,，]+)$/, '次の楽曲 ID は存在しません。$1'],
  [/^当前歌曲仍存在依赖，禁止删除：.+$/, 'この楽曲を参照するデータがあるため削除できません'],
  [/^该歌曲没有.+谱$/, 'この楽曲には該当する難易度の譜面がありません']
];

// Translate only messages emitted as request failures, never user content or
// structured API results. Machine-readable status codes remain unchanged.
export function publicFailure(message: string, status: number, locale: string, t: (key: string) => string) {
  if (/^hiroba-[a-z-]+$/.test(message)) {
    const key = 'arcade.error.' + message;
    const help = t(key);
    return help === key ? message : help;
  }
  if (locale !== 'ja') return message;
  if (Object.hasOwn(ja, message)) return ja[message as keyof typeof ja];
  if (!/[一-鿿]/.test(message) || /[ぁ-ヿ]/.test(message)) return message;
  for (const [pattern, text] of patterns) if (pattern.test(message)) return message.replace(pattern, text);
  const specific = hirobaMessage(message, locale, '');
  if (specific) return specific;
  if (status === 401) return 'ログインしてください';
  if (status === 403) return 'この操作を行う権限がありません';
  if (status === 404) return '指定されたデータが見つかりません';
  if (status === 409) return '状態が変わりました。再読み込みしてからやり直してください';
  if (status === 429) return '操作回数が多すぎます。しばらくお待ちください';
  if (status >= 500) return '現在サービスを利用できません。しばらくしてからやり直してください';
  return 'リクエストを処理できませんでした。入力内容を確認してください';
}
