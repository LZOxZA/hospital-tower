'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { createApp } = require('../server');
const { loadConfig } = require('../src/config');
const { createFileStore } = require('../src/store');
const { createWhatsApp } = require('../src/whatsapp');
const { createBot } = require('../src/bot');
const { createScheduler } = require('../src/scheduler');
const { createClaude } = require('../src/claude');

const NOW = () => new Date(2026, 11, 1, 10, 0);
const quiet = { info() {}, warn() {}, error() {} };
const OWNER = '15550001234';

async function setup({ whatsapp: waOn = true, password = 'correct-horse-battery', claude = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-'));
  const env = { APP_PASSWORD: password, DATA_FILE: path.join(dir, 'store.json') };
  if (waOn) Object.assign(env, { WHATSAPP_TOKEN: 'tok', WHATSAPP_PHONE_NUMBER_ID: '999', WHATSAPP_APP_SECRET: 'appsecret', WHATSAPP_VERIFY_TOKEN: 'verify-me', OWNER_WHATSAPP: '+1 555 000 1234' });
  const cfg = loadConfig(env);
  const store = await createFileStore({ file: cfg.dataFile });
  const sent = [];
  const fetchImpl = async (url, init) => { sent.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization }); return new Response(JSON.stringify({ messages: [{ id: 'wamid.out' }] }), { status: 200 }); };
  const whatsapp = createWhatsApp(cfg, { fetchImpl, log: quiet });
  const bot = createBot({ store, claude, now: NOW, log: quiet });
  const app = createApp({ cfg, store, whatsapp, claude, bot, log: quiet, now: NOW });
  const server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, url, body, headers = {}) => {
    const res = await fetch(base + url, { method, headers: Object.assign({ 'Content-Type': 'application/json', cookie }, headers), body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    let data = null; const txt = await res.text(); try { data = JSON.parse(txt); } catch (e) { data = txt; }
    return { status: res.status, data };
  };
  const t = { cfg, store, whatsapp, sent, call, base, close: () => new Promise(r => server.close(r)), app };
  return t;
}
const sign = (body, secret = 'appsecret') => 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
const waBody = (from, text, id = 'wamid.' + Math.random()) => JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: { metadata: { phone_number_id: '999' }, messages: [{ id, from, type: 'text', text: { body: text } }] } }] }] });
const waitFor = async (fn, ms = 2000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise(r => setTimeout(r, 20)); } return false; };

test('the API needs the password, and a wrong one is refused', async () => {
  const t = await setup();
  try {
    assert.equal((await t.call('GET', '/api/state')).status, 401);
    assert.equal((await t.call('POST', '/api/login', { password: 'nope' })).status, 401);
    assert.equal((await t.call('POST', '/api/login', { password: 'correct-horse-battery' })).status, 200);
    const s = await t.call('GET', '/api/state');
    assert.equal(s.status, 200);
    assert.equal(s.data.config.whatsapp.owner, '…1234');
    assert.equal(JSON.stringify(s.data).includes('appsecret'), false);
  } finally { await t.close(); }
});

test('papers can be written, submitted, approved and deleted', async () => {
  const t = await setup();
  try {
    await t.call('POST', '/api/login', { password: 'correct-horse-battery' });
    assert.equal((await t.call('POST', '/api/leaves', { type: 'sick', start: '2026-12-05', end: '2026-12-04' })).status, 400);
    const c = await t.call('POST', '/api/leaves', { type: 'sick', start: '2026-11-29', end: '2026-11-30', note: 'flu' });
    assert.equal(c.status, 201); assert.equal(c.data.days, 2); assert.equal(c.data.status, 'draft');
    assert.equal((await t.call('POST', '/api/leaves/submit-all')).data.submitted, 1);
    assert.equal((await t.call('PATCH', `/api/leaves/${c.data.id}`, { status: 'approved', certificate: true })).data.status, 'approved');
    assert.equal((await t.call('PATCH', `/api/leaves/${c.data.id}`, { status: 'lost' })).status, 400);
    assert.equal((await t.call('PUT', '/api/profile', { annualEntitlement: 999 })).status, 400);
    assert.equal((await t.call('PUT', '/api/profile', { annualEntitlement: 21 })).data.annualEntitlement, 21);
    assert.equal((await t.call('PUT', '/api/profile', { annualBalance: { left: -3 } })).status, 400);
    const p = (await t.call('PUT', '/api/profile', { annualBalance: { left: 17 } })).data;
    assert.deepEqual(p.annualBalance, { date: '2026-12-01', left: 17 });
    assert.equal((await t.call('GET', '/api/state')).data.profile.annualBalance.left, 17);
    assert.equal((await t.call('DELETE', `/api/leaves/${c.data.id}`)).status, 200);
    assert.equal((await t.call('DELETE', `/api/leaves/${c.data.id}`)).status, 404);
  } finally { await t.close(); }
});

test('requests from another site are refused', async () => {
  const t = await setup();
  try {
    await t.call('POST', '/api/login', { password: 'correct-horse-battery' });
    const r = await t.call('POST', '/api/leaves', { type: 'sick', start: '2026-12-01' }, { Origin: 'https://evil.example' });
    assert.equal(r.status, 403);
  } finally { await t.close(); }
});

test('webhook verification echoes the challenge only with the right token', async () => {
  const t = await setup();
  try {
    assert.equal((await t.call('GET', '/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=42')).status, 403);
    const ok = await t.call('GET', '/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=42');
    assert.equal(ok.status, 200); assert.equal(ok.data, 42);
  } finally { await t.close(); }
});

test('a signed message from the owner is saved as a draft and answered once', async () => {
  const t = await setup();
  try {
    const body = waBody(OWNER, 'Sick leave today and tomorrow', 'wamid.A');
    assert.equal((await t.call('POST', '/webhook/whatsapp', body, { 'x-hub-signature-256': sign(body, 'wrong') })).status, 401);
    assert.equal((await t.call('POST', '/webhook/whatsapp', body, { 'x-hub-signature-256': sign(body) })).status, 200);
    assert.ok(await waitFor(() => t.sent.length === 1));
    assert.equal(t.sent[0].body.to, OWNER);
    assert.equal(t.sent[0].auth, 'Bearer tok');
    assert.match(t.sent[0].body.text.body, /Saved as a draft: Sick leave 1 Dec → 2 Dec 2026 \(2 days\)/);
    assert.match(t.sent[0].body.text.body, /Sick leave left for 2026: 13 of 15 days/);
    // Meta retries the same delivery: no second paper, no second reply
    await t.call('POST', '/webhook/whatsapp', body, { 'x-hub-signature-256': sign(body) });
    await new Promise(r => setTimeout(r, 100));
    assert.equal(t.sent.length, 1);
    assert.equal((await t.store.listLeaves()).length, 1);
  } finally { await t.close(); }
});

test('messages from other numbers are ignored', async () => {
  const t = await setup();
  try {
    const body = waBody('15559998888', 'Annual leave 20-24 Dec');
    await t.call('POST', '/webhook/whatsapp', body, { 'x-hub-signature-256': sign(body) });
    await new Promise(r => setTimeout(r, 100));
    assert.equal(t.sent.length, 0);
    assert.equal((await t.store.listLeaves()).length, 0);
  } finally { await t.close(); }
});

test('bot commands: balance, submit and undo', async () => {
  const t = await setup();
  try {
    const send = async text => { const n = t.sent.length; const b = waBody(OWNER, text); await t.call('POST', '/webhook/whatsapp', b, { 'x-hub-signature-256': sign(b) }); await waitFor(() => t.sent.length > n); return t.sent[t.sent.length - 1].body.text.body; };
    assert.match(await send('Permission 3 Dec 9 to 11am'), /Permission on 3 Dec 2026, 9am–11am/);
    assert.match(await send('اجازة عارضة بكرة'), /Casual leave 2 Dec 2026/);
    assert.match(await send('UNDO'), /Removed: Casual leave/);
    assert.match(await send('balance'), /Permissions \(December\): 1 of 4 used, 3 left/);
    assert.match(await send('submit'), /Submitted 1 paper/);
    assert.match(await send('what?'), /could not tell/);
  } finally { await t.close(); }
});

test('the daily reminder is sent once, after its time, using the template when set', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-'));
  const store = await createFileStore({ file: path.join(dir, 's.json') });
  const cfg = loadConfig({ WHATSAPP_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: '9', WHATSAPP_APP_SECRET: 's', WHATSAPP_VERIFY_TOKEN: 'v', OWNER_WHATSAPP: OWNER, REMINDER_TIME: '16:00', WHATSAPP_REMINDER_TEMPLATE: 'leave_reminder' });
  const sent = [];
  const whatsapp = createWhatsApp(cfg, { fetchImpl: async (u, i) => { sent.push(JSON.parse(i.body)); return new Response('{}', { status: 200 }); }, log: quiet });
  let clock = new Date(2026, 11, 1, 15, 59);
  const s = createScheduler({ store, whatsapp, cfg, now: () => clock, log: quiet });
  assert.equal((await s.tick()).reason, 'too early');
  clock = new Date(2026, 11, 1, 16, 1);
  assert.equal((await s.tick()).sent, true);
  assert.equal((await s.tick()).reason, 'already sent');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'template');
  assert.equal(sent[0].template.name, 'leave_reminder');
  const param = sent[0].template.components[0].parameters[0].text;
  assert.equal(/\n/.test(param), false);
  assert.match(param, /Did you take a permission today\?/);
});

test('Claude reads messages through structured output, and a refusal falls back to the built-in reader', async () => {
  const calls = [];
  const fake = { beta: { messages: { create: async req => { calls.push(req); return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ type: 'annual', start: '2026-12-20', end: '2026-12-24', days: 5, timeFrom: '', timeTo: '', note: 'family trip', certificate: false }) }] }; } } } };
  const claude = createClaude(loadConfig({}), { client: fake });
  const p = await claude.parseLeave('vacation next week', NOW());
  assert.deepEqual([p.type, p.start, p.end, p.days], ['annual', '2026-12-20', '2026-12-24', 5]);
  assert.equal(calls[0].model, 'claude-opus-5-5');
  assert.equal(calls[0].output_config.format.type, 'json_schema');
  assert.equal(calls[0].fallbacks, 'default');

  const refusing = { beta: { messages: { create: async () => ({ stop_reason: 'refusal', content: [] }) } } };
  const t = await setup({ claude: createClaude(loadConfig({}), { client: refusing }) });
  try {
    await t.call('POST', '/api/login', { password: 'correct-horse-battery' });
    const r = await t.call('POST', '/api/parse', { text: 'Sick leave today' });
    assert.equal(r.status, 200); assert.equal(r.data.by, 'local'); assert.equal(r.data.parsed.type, 'sick');
  } finally { await t.close(); }
});

test('the page and its scripts are served with a content security policy', async () => {
  const t = await setup({ whatsapp: false });
  try {
    const res = await fetch(t.base + '/');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
    assert.match(await res.text(), /Hospital Tower/);
    assert.equal((await fetch(t.base + '/leave-core.js')).status, 200);
    assert.equal((await fetch(t.base + '/webhook/whatsapp', { method: 'POST', body: '{}' })).status, 404);
  } finally { await t.close(); }
});
