/** Dedicated, bounded server-to-server reads. No browser input supplies a host or credential. */
export class PortfolioProviderError extends Error {
  constructor(readonly state: 'waiting' | 'missing' | 'unavailable') {
    super('Recommendation portfolio provider unavailable');
    this.name = 'PortfolioProviderError';
  }
}

const MAX_BYTES = 256 * 1024;
const DEADLINE_MS = 8_000;
const unavailable = () => new PortfolioProviderError('unavailable');

export function portfolioProviderConfig(env: Record<string, string | undefined> = process.env) {
  try {
    const base = new URL(env.BOT_PORTFOLIO_BASE_URL || '');
    const token = env.BOT_PORTFOLIO_TOKEN || '';
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash ||
        base.pathname !== '/' || !/^[A-Za-z0-9_-]{32,256}$/.test(token)) throw unavailable();
    return { origin: base.origin, token };
  } catch { throw unavailable(); }
}

async function boundedJson(response: Response, token: string): Promise<unknown> {
  if (!response.body || Number(response.headers.get('content-length')) > MAX_BYTES) throw unavailable();
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0, text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) throw unavailable();
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    if (text.includes(token)) throw unavailable();
    const value = JSON.parse(text);
    if (JSON.stringify(value).includes(token)) throw unavailable();
    return value;
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

export async function readBotPortfolio(
  identity: string,
  action?: { batchId: string; actionId: string },
  options: { env?: Record<string, string | undefined>; fetch?: typeof fetch } = {}
): Promise<unknown> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(identity) || action &&
      (!/^[a-f0-9]{32}$/.test(action.batchId) || !/^[a-f0-9]{64}$/.test(action.actionId))) throw unavailable();
  if (process.env.TAIKO_DA2_MODE === 'production') {
    try {
      const { computeChannel } = await import('../../infrastructure/da2/compute-channel.ts');
      const body = await computeChannel('portfolio', action ? [identity,action.batchId,action.actionId] : [identity]);
      if (body.length > MAX_BYTES) throw unavailable();
      const response = JSON.parse(body.toString('utf8'));
      if (response.status === 200 && response.result) return response.result;
      throw new PortfolioProviderError(response.status === 409 ? 'waiting' : response.status === 404 ? 'missing' : 'unavailable');
    } catch (error) {
      if (error instanceof PortfolioProviderError) throw error;
      throw unavailable();
    }
  }
  // An isolated migration run may never use the live Bot endpoint or its credentials.
  if (process.env.TAIKO_DA2_RUN_ID !== undefined) throw unavailable();
  const { origin, token } = portfolioProviderConfig(options.env);
  const prefix = `${origin}/internal/v1/recommendation-portfolios/${encodeURIComponent(identity)}`;
  const path = action ? `${prefix}/batches/${action.batchId}/actions/${action.actionId}` : `${prefix}/current`;
  try {
    const response = await (options.fetch || fetch)(path, {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(DEADLINE_MS),
      headers: { Authorization: `Bearer ${token}`, Accept: action ? 'application/vnd.taiko.portfolio-action.v2+json' : 'application/json' }
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new PortfolioProviderError(response.status === 409 ? 'waiting' : response.status === 404 ? 'missing' : 'unavailable');
    }
    return await boundedJson(response, token);
  } catch (error) {
    if (error instanceof PortfolioProviderError) throw error;
    // Neither upstream messages, URLs, headers nor network diagnostics cross this boundary.
    throw unavailable();
  }
}
