'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../server');
const { loadConfig } = require('../src/config');
const { createFileStore } = require('../src/store');
const { createWhatsApp } = require('../src/whatsapp');
const { createBot } = require('../src/bot');
const Keys = require('../src/keys');

const quiet = { info() {}, warn() {}, error() {} };
const GOOD = 'sk-ant-api03-' + 'a'.repeat(40) + 'WXYZ';

async function setup({ checkKey }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-key-'));
  const file = path.join(dir, 's.json');
  const cfg = loadConfig({ APP_PASSWORD: 'correct-horse-battery', DATA_FILE: file });
  const store = await createFileStore({ file });
  let restarts = 0;
  const app = createApp({ cfg, store, whatsapp: createWhatsApp(cfg, { log: quiet }), claude: null, bot: createBot({ store, log: quiet }), log: quiet,
    checkKey, restart: () => { restarts++; } });
  const server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const txt = await res.text(); let data = txt; try { data = JSON.parse(txt); } catch (e) { /* text */ }
    return { status: res.status, data };
  };
  await call('POST', '/api/login', { password: 'correct-horse-battery' });
  return { cfg, store, file, call, restarts: () => restarts, close: () => new Promise(r => server.close(r)) };
}

test('a key pasted on the website is checked, stored encrypted, and triggers a restart', async () => {
  const checked = [];
  const t = await setup({ checkKey: async (key, model) => { checked.push([key, model]); } });
  try {
    assert.equal((await t.call('PUT', '/api/claude-key', { key: 'hello' })).status, 400);
    const r = await t.call('PUT', '/api/claude-key', { key: '  ' + GOOD + ' ' });
    assert.equal(r.status, 200); assert.equal(r.data.ending, 'WXYZ');
    assert.deepEqual(checked, [[GOOD, 'claude-opus-5-5']]);
    assert.equal(t.restarts(), 1);
    assert.equal(fs.readFileSync(t.file, 'utf8').includes(GOOD), false); // never stored in plain text
    const saved = await Keys.loadSavedKey(t.store, t.cfg, quiet);
    assert.equal(saved.key, GOOD);
    // the key never comes back through the API
    assert.equal(JSON.stringify((await t.call('GET', '/api/state')).data).includes(GOOD), false);
    assert.equal((await t.call('DELETE', '/api/claude-key')).status, 200);
    assert.equal(t.restarts(), 2);
    assert.equal(await Keys.loadSavedKey(t.store, t.cfg, quiet), null);
    assert.equal((await t.call('DELETE', '/api/claude-key')).status, 404);
  } finally { await t.close(); }
});

test('a key Claude refuses is not saved and the app keeps running', async () => {
  const t = await setup({ checkKey: async () => { throw { status: 400, message: 'Claude refused this key.' }; } });
  try {
    const r = await t.call('PUT', '/api/claude-key', { key: GOOD });
    assert.equal(r.status, 400); assert.match(r.data.error, /refused/);
    assert.equal(t.restarts(), 0);
    assert.equal(await t.store.getSetting(Keys.SETTING, null), null);
  } finally { await t.close(); }
});

test('the saved key cannot be read with a different app password', () => {
  const box = Keys.seal(loadConfig({ APP_PASSWORD: 'first-password-123' }), GOOD);
  assert.equal(Keys.open(loadConfig({ APP_PASSWORD: 'first-password-123' }), box), GOOD);
  assert.throws(() => Keys.open(loadConfig({ APP_PASSWORD: 'other-password-123' }), box));
});

test('the key endpoints need the password', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-key-'));
  const cfg = loadConfig({ APP_PASSWORD: 'correct-horse-battery', DATA_FILE: path.join(dir, 's.json') });
  const store = await createFileStore({ file: cfg.dataFile });
  let restarted = false;
  const app = createApp({ cfg, store, whatsapp: createWhatsApp(cfg, { log: quiet }), claude: null, bot: createBot({ store, log: quiet }), log: quiet, checkKey: async () => {}, restart: () => { restarted = true; } });
  const server = await new Promise(r => { const s2 = app.listen(0, () => r(s2)); });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/claude-key`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: GOOD }) });
    assert.equal(res.status, 401);
    assert.equal(restarted, false);
  } finally { await new Promise(r => server.close(r)); }
});

test('the Monthly stat file is served only after signing in', async () => {
  const t = await setup({ checkKey: async () => {} });
  try {
    const r = await t.call('GET', '/api/docs/monthly-stat');
    assert.equal(r.status, 200);
    assert.match(r.data, /^# Lab Stats Agent/);
    assert.equal((await t.call('GET', '/api/docs/../../etc/passwd')).status, 404);
    assert.equal((await t.call('GET', '/api/docs/other')).status, 404);
    await t.call('POST', '/api/logout');
    assert.equal((await t.call('GET', '/api/docs/monthly-stat')).status, 401);
  } finally { await t.close(); }
});
