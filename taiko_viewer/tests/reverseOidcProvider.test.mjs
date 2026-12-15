import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { generateKeyPair, exportJWK } from 'jose';
import { installSchemaModuleLoader } from '../scripts/schema_module_loader.mjs';
const loader = installSchemaModuleLoader();
// An empty store for the unknown client lookup. Integration runs use real PG.
const offline = !process.env.DA2_TEST_SOCKET && registerHooks({
  load(url, context, next) {
    if (!url.endsWith('/da2/connection.ts')) return next(url, context);
    return {format: 'module', shortCircuit: true, source: `
      export const numericId = Number;
      export function transaction(domain, read) {
        if (domain !== 'identity') throw Error('Unexpected domain');
        return read((sql, ...args) => {
          if (sql === 'o.id') return sql;
          if (sql.join('?').includes('FROM identity.web_oidc_provider_objects') &&
              args.includes('Client') && args.includes('Sakura')) return [];
          throw Error('Unexpected provider query');
        }, 'run');
      }
    `};
  }
});
const { createViewerProvider } = await import('../server/services/reverse-oidc/provider.ts');

test('maintained Provider registers only the fixed issuer and confidential code client', async () => {
  const { privateKey } = await generateKeyPair('RS256', {extractable:true});
  const key = {...await exportJWK(privateKey), kid:'isolated-test',use:'sig',alg:'RS256'};
  const provider = createViewerProvider({oidcSubject:async()=>null},
    {clientSecret:'isolated-test-client-secret-not-production',cookieKeys:['isolated-test-cookie-key-not-production'],jwks:{keys:[key]}});
  assert.equal(provider.issuer,'https://viewer.sakura-bot.cn/oidc');
  const client = await provider.Client.find('OurTaiko');
  assert.deepEqual(client.redirectUris,['https://sso.ourtaiko.org/login/sakura/callback/']);
  assert.deepEqual(client.responseTypes,['code']);
  assert.deepEqual(client.grantTypes,['authorization_code']);
  assert.equal(client.idTokenSignedResponseAlg,'RS256');
  assert.equal(await provider.Client.find('Sakura'),undefined);
});
test.after(()=>{ if (offline) offline.deregister(); loader.deregister(); });
