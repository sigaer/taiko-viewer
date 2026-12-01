import test from 'node:test';
import assert from 'node:assert/strict';
import { portfolioProviderConfig, readBotPortfolio, PortfolioProviderError } from '../server/services/recommendation-portfolio/provider.ts';

const env = { BOT_PORTFOLIO_BASE_URL: 'https://bot.example', BOT_PORTFOLIO_TOKEN: 'synthetic_portfolio_credential_1234567890' };

test('only dedicated HTTPS server configuration can select the upstream', () => {
  assert.deepEqual(portfolioProviderConfig(env), { origin: 'https://bot.example', token: env.BOT_PORTFOLIO_TOKEN });
  for (const base of ['', 'http://bot.example', 'https://user:password@bot.example', 'https://bot.example/?token=x', 'https://bot.example/#x', 'https://bot.example/other']) {
    assert.throws(() => portfolioProviderConfig({ ...env, BOT_PORTFOLIO_BASE_URL: base }), PortfolioProviderError);
  }
  assert.throws(() => portfolioProviderConfig({ ...env, BOT_PORTFOLIO_TOKEN: '' }), PortfolioProviderError);
});

test('only GET current or one action; no cookies, query identities, exposure, refresh or rotation requests', async () => {
  const calls: Array<{ path: string; options: RequestInit }> = [];
  const transport = async (path: string | URL | Request, options: RequestInit) => {
    calls.push({ path: String(path), options });
    return Response.json({ synthetic: true });
  };
  await readBotPortfolio('7', undefined, { env, fetch: transport as typeof fetch });
  await readBotPortfolio('7', { batchId: 'b'.repeat(32), actionId: 'a'.repeat(64) }, { env, fetch: transport as typeof fetch });
  assert.equal(calls[0].path, 'https://bot.example/internal/v1/recommendation-portfolios/7/current');
  assert.equal(calls[1].path, `https://bot.example/internal/v1/recommendation-portfolios/7/batches/${'b'.repeat(32)}/actions/${'a'.repeat(64)}`);
  for (const call of calls) {
    assert.equal(call.options.method, 'GET');
    assert.equal(call.options.redirect, 'error');
    assert.equal(call.options.cache, 'no-store');
    assert.deepEqual(Object.keys(call.options.headers!), ['Authorization', 'Accept']);
    assert.ok(call.options.signal);
    assert.equal(call.options.body, undefined);
  }
});

test('invalid path identities fail before network IO', async () => {
  const transport = async () => { throw Error('network must not be used'); };
  for (const identity of ['../7', '7?taikoId=8', '7/refresh', 'a'.repeat(129)]) {
    await assert.rejects(readBotPortfolio(identity, undefined, { env, fetch: transport }), PortfolioProviderError);
  }
  await assert.rejects(readBotPortfolio('7', { batchId: 'bad', actionId: 'bad' }, { env, fetch: transport }), PortfolioProviderError);
});

test('upstream errors never carry credentials, upstream body or private diagnostics', async () => {
  for (const status of [401, 403, 404, 409, 500, 503]) {
    const transport = async () => new Response(env.BOT_PORTFOLIO_TOKEN + ' private player data', { status });
    await assert.rejects(readBotPortfolio('7', undefined, { env, fetch: transport }), (error: unknown) => {
      assert.ok(error instanceof PortfolioProviderError);
      assert.equal(error.state, status === 409 ? 'waiting' : status === 404 ? 'missing' : 'unavailable');
      assert.equal(String(error).includes(env.BOT_PORTFOLIO_TOKEN), false);
      return true;
    });
  }
  await assert.rejects(readBotPortfolio('7', undefined, { env, fetch: async () => { throw Error(env.BOT_PORTFOLIO_TOKEN); } }), PortfolioProviderError);
});

test('response byte bounds and JSON validity apply even without Content-Length', async () => {
  for (const response of [new Response('invalid JSON'), new Response('x'.repeat(256 * 1024 + 1)),
                         new Response('{}', { headers: { 'content-length': String(256 * 1024 + 1) } })]) {
    await assert.rejects(readBotPortfolio('7', undefined, { env, fetch: async () => response }), PortfolioProviderError);
  }
  await assert.rejects(readBotPortfolio('7', undefined, { env, fetch: async () => Response.json({ reason: env.BOT_PORTFOLIO_TOKEN }) }), PortfolioProviderError);
});
