import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../plugins/account-changes.client.ts', import.meta.url))],
  bundle: true, write: false, format: 'iife', platform: 'browser', logLevel: 'silent',
});

function tab({ broadcast = true, blocked = false } = {}) {
  const state = {}, events = {}, data = new Map(), sent = [];
  let mount, notify, channel, time = 100;
  const session = { id: 42, reloads: 0 };
  const accountUser = { value: { id: 42 } };
  runInNewContext(outputFiles[0].text, {
    performance: { timeOrigin: time }, Date: { now: () => ++time },
    localStorage: {
      getItem(key) { if (blocked) throw Error(); return data.get(key) ?? null; },
      setItem(key, value) { if (blocked) throw Error(); data.set(key, value); },
    },
    BroadcastChannel: broadcast ? class {
      constructor() { channel = this; }
      postMessage(message) { sent.push(message); }
    } : undefined,
    useState: (key, initial) => state[key] ??= { value: initial() },
    useAccountAuthStatus: () => ({
      accountUser, resolveAccountUser: async () => session.id ? { id: session.id } : null,
    }),
    window: { location: { reload() { session.reloads++; } }, addEventListener: (name, fn) => { events[name] = fn; } },
    onNuxtReady(callback) { mount = callback; },
    defineNuxtPlugin(init) {
      notify = init()
        .provide.notifyAccountChange;
    },
  });
  return { state, events, data, channel, mount, notify, sent, session,
    changes: () => state['account-other-tab'].value };
}

test('a switch between SSR and subscription refreshes the mounted tab once', () => {
  const page = tab();
  page.data.set('viewer-account:bindings', '101');
  page.data.set('viewer-account:scores', '99');
  page.mount();
  assert.equal(page.state['account-binding-generation'].value, 1);
  assert.equal(page.state['account-home-generation'].value, 0);
  page.events.pageshow({ persisted: true });
  assert.equal(page.changes(), 1);
  page.data.set('viewer-account:scores', '102');
  page.events.pageshow({ persisted: true });
  assert.equal(page.changes(), 2);
  assert.equal(page.state['account-home-generation'].value, 1);
  assert.deepEqual(page.sent, []);
});

test('messages during hydration wait for the page, including when storage is blocked', () => {
  const page = tab({ blocked: true });
  page.channel.onmessage({ data: 'bindings' });
  assert.equal(page.changes(), 0);
  page.mount();
  assert.equal(page.changes(), 1);
  page.notify('scores');
  assert.deepEqual(page.sent, ['scores']);
  assert.equal(page.changes(), 1);
});

test('storage events refresh other tabs without broadcasting account details', () => {
  const page = tab({ broadcast: false });
  page.mount();
  page.notify('bindings');
  assert.deepEqual([...page.data], [['viewer-account:bindings', '101']]);
  page.events.storage();
  assert.equal(page.changes(), 0);
  page.data.set('viewer-account:bindings', '102');
  page.events.storage();
  assert.equal(page.changes(), 1);
});

test('other tabs recheck the session and reset private page state only on an identity change', async () => {
  const page = tab();
  page.mount();
  page.channel.onmessage({ data: 'session' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.session.reloads, 0);
  page.session.id = null;
  page.channel.onmessage({ data: 'session' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.session.reloads, 1);
});
