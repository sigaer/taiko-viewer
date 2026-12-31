import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parse } from '@vue/compiler-sfc';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const messages = name => JSON.parse(read('locales/' + name + '.json'));
const variables = text => [...new Set(text.match(/\{[\w.]+\}/gu) ?? [])].sort();

test('Chinese and Japanese catalogues expose matching message keys and variables', () => {
  function walk(zh, ja, path) {
    if (typeof zh === 'string') {
      assert.equal(typeof ja, 'string', path);
      assert.equal(!!zh.trim(), !!ja.trim(), path);
      assert.deepEqual(variables(zh), variables(ja), path);
      return;
    }
    if (zh === null || typeof zh !== 'object') return assert.equal(ja, zh, path);
    assert.equal(Array.isArray(zh), Array.isArray(ja), path);
    assert.deepEqual(Object.keys(zh).sort(), Object.keys(ja).sort(), path);
    for (const [key, value] of Object.entries(zh)) walk(value, ja[key], path + '.' + key);
  }
  walk(messages('zh'), messages('ja'), 'messages');
});

test('admin UI has no untranslated static text and each translation keeps its arguments', () => {
  const dictionary = messages('admin.ja'), used = new Set();
  const pages = readdirSync(new URL('../pages/admin/taiko/', import.meta.url), { recursive: true })
    .filter(path => path.endsWith('.vue')).map(path => 'pages/admin/taiko/' + path);
  for (const file of [...pages, 'layouts/admin-taiko.vue', 'components/admin/AdminShellNav.vue']) {
    const source = read(file);
    const { descriptor, errors } = parse(source, { filename: file });
    assert.deepEqual(errors, [], file);
    for (const match of source.matchAll(/adminText\(('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g)) {
      const key = match[1].slice(1, -1).replace(/\\u0022/g, '"').replace(/\\(['"])/g, '$1');
      assert.ok(dictionary[key]?.trim(), file + ' ' + key);
      assert.deepEqual(variables(dictionary[key]), variables(key), key);
      used.add(key);
    }
    function walk(node) {
      if (node.type === 2) assert.doesNotMatch(node.content, /\p{Script=Han}/u, file + ' ' + node.content);
      for (const attr of node.props ?? []) {
        if (attr.type === 6 && attr.value && /^(?:placeholder|title|aria-label|alt|label)$/.test(attr.name))
          assert.doesNotMatch(attr.value.content, /\p{Script=Han}/u, file + ' ' + attr.name);
      }
      for (const child of node.children ?? []) walk(child);
    }
    if (descriptor.template) walk(descriptor.template.ast);
  }
  assert.deepEqual([...used].sort(), Object.keys(dictionary).sort());
});

test('both languages preserve admin login and disabled annual routes', async () => {
  const source = read('middleware/admin-auth.ts').replace('export default ', 'return ');
  for (const prefix of ['', '/ja']) {
    for (const signedIn of [false, true]) {
      const middleware = new Function('defineNuxtRouteMiddleware', 'useLocalePath', 'useAdminAuthStatus', 'navigateTo', source)(
        fn => fn, () => path => prefix + path, () => ({ isAuthenticated: async () => signedIn }), path => path);
      for (const page of ['annual-beta', 'annual-summaries', 'annual-summaries/42', 'annual-summaries/preview-7', 'songs']) {
        const redirected = await middleware({ path: prefix + '/admin/taiko/' + page });
        assert.equal(redirected, !signedIn ? prefix + '/admin/taiko/login'
          : page.startsWith('annual-') ? prefix + '/admin/taiko/dashboard' : undefined);
      }
    }
  }
});

test('static message references in Viewer resolve in the shared catalogue', () => {
  const catalogue = messages('zh'), missing = new Set();
  const directories = ['layouts', 'pages', 'components', 'composables', 'middleware', 'plugins', 'utils', 'lib', 'server'];
  const files = ['app.vue'];
  for (const dir of directories) {
    const paths = readdirSync(new URL('../' + dir + '/', import.meta.url), { recursive: true });
    files.push(...paths.filter(path => /\.(?:vue|ts|m?js)$/.test(path)).map(path => dir + '/' + path));
  }
  for (const file of files) {
    const source = read(file);
    for (const [, , key] of source.matchAll(/\b(?:t|te|tm|translate)\(\s*(["'])([a-zA-Z][\w.]+)\1\s*[,)]/g)) {
      if (key.split('.').reduce((value, part) => value?.[part], catalogue) == null)
        missing.add(file + ' ' + key);
    }
  }
  assert.deepEqual([...missing], []);
});
