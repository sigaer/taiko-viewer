import { parseHirobaBrowserExport, HIROBA_EXPORT_MAX_BYTES } from './hirobaBrowserExport.ts';

export const VIEWER_ORIGIN = 'https://viewer.sakura-bot.cn';
export const HIROBA_ORIGIN = 'https://donderhiroba.jp';
const prefix = 'sakura-hiroba-transfer:';
const validChannel = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);

export type ImportResult = { created: number; updated: number; unchanged: number; skipped: number; locked?: number };
export type TransferResult = { ok: boolean; message?: string; result?: ImportResult };

function validatePayload(payload: unknown) {
  if (new Blob([JSON.stringify(payload)]).size > HIROBA_EXPORT_MAX_BYTES) throw Error('成绩数据超过 10 MiB');
  const data = parseHirobaBrowserExport(payload);
  if (!data) throw Error('请重新读取 Hiroba 成绩');
  return data;
}

/** The new tab owns Viewer login and performs the existing same-origin import. */
export function sendHirobaToViewer(payload: unknown, done: (result: TransferResult) => void, source = window, locale = 'zh') {
  const data = validatePayload(payload);
  const channel = source.crypto.randomUUID();
  let popup: Window | null = null;
  let settled = false;
  let timer: number | undefined;
  const deadline = Date.now() + 10 * 60 * 1000;
  function finish(result: TransferResult) {
    if (settled) return;
    settled = true;
    source.removeEventListener('message', receive);
    source.clearInterval(timer);
    done(result);
  }
  function receive(event: MessageEvent) {
    if (event.origin !== VIEWER_ORIGIN || event.source !== popup || !popup || event.data?.channel !== channel) return;
    if (event.data.type === prefix + 'ready') popup.postMessage({ type: prefix + 'data', channel, payload: data }, VIEWER_ORIGIN);
    if (event.data.type === prefix + 'result' && event.data.taikoNo === data.taikoNo && typeof event.data.ok === 'boolean')
      finish({ ok: event.data.ok, message: String(event.data.message || '').slice(0, 300), result: event.data.result });
  }
  source.addEventListener('message', receive);
  try { popup = source.open(`${VIEWER_ORIGIN}${locale === 'ja' ? '/ja' : ''}/account/hiroba-import?channel=${channel}`, '_blank'); }
  catch (error) { source.removeEventListener('message', receive); throw error; }
  if (!popup) {
    source.removeEventListener('message', receive);
    throw Error('请允许打开 Viewer 窗口，再点击发送；也可以下载 JSON 导入');
  }
  timer = source.setInterval(() => {
    if (popup?.closed) finish({ ok: false, message: 'Viewer 窗口已关闭，可重新发送或下载 JSON' });
    else if (Date.now() > deadline) finish({ ok: false, message: '等待 Viewer 超时，可重新发送或下载 JSON' });
  }, 1000);
  return () => finish({ ok: false, message: '发送已取消' });
}

/** Accept one payload only, from the exact opening Hiroba window and channel. */
export function receiveHirobaFromOpener(
  consume: (payload: NonNullable<ReturnType<typeof parseHirobaBrowserExport>>) => Promise<TransferResult>,
  source = window
) {
  const channel = new URLSearchParams(source.location.search).get('channel');
  const opener = source.opener as Window | null;
  if (!opener || !validChannel(channel)) throw Error('请在 Hiroba 脚本中点击「发送并导入」');
  let accepted = false;
  let disposed = false;
  let timer: number | undefined;
  const ready = () => opener.postMessage({ type: prefix + 'ready', channel }, HIROBA_ORIGIN);
  const receive = async (event: MessageEvent) => {
    if (accepted || disposed || event.origin !== HIROBA_ORIGIN || event.source !== opener
        || event.data?.channel !== channel || event.data?.type !== prefix + 'data') return;
    let data: NonNullable<ReturnType<typeof parseHirobaBrowserExport>>;
    try { data = validatePayload(event.data.payload); } catch { return; }
    accepted = true;
    source.clearInterval(timer);
    let response: TransferResult;
    try {
      response = await consume(data);
    } catch (error) { response = { ok: false, message: (error as Error).message }; }
    if (!disposed) opener.postMessage({ type: prefix + 'result', channel, taikoNo: data.taikoNo, ...response }, HIROBA_ORIGIN);
  };
  source.addEventListener('message', receive);
  timer = source.setInterval(ready, 1000);
  ready();
  return () => { disposed = true; source.clearInterval(timer); source.removeEventListener('message', receive); };
}
