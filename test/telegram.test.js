'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadConfig, configProblems } = require('../src/config');
const { createFileStore } = require('../src/store');
const { createBot, markdownToChat } = require('../src/bot');
const { createTelegram, createTelegramPoller, toTelegramHtml } = require('../src/telegram');
const { createScheduler } = require('../src/scheduler');

const NOW = () => new Date(2026, 11, 1, 10, 0);
const quiet = { info() {}, warn() {}, error() {} };
const TOKEN = '123456789:AAHfakefakefakefakefakefakefake12345';
const OWNER = 5550001;

async function setup({ owner = String(OWNER), claude = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-tg-'));
  const store = await createFileStore({ file: path.join(dir, 's.json') });
  const cfg = loadConfig({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_OWNER_ID: owner });
  const sent = [], calls = [];
  const fetchImpl = async (url, init) => {
    if (url.includes('/file/bot')) return new Response(Buffer.from('fake-jpeg-bytes'), { status: 200 });
    const method = url.split('/').pop(); const body = init && init.body ? JSON.parse(init.body) : {};
    calls.push({ method, body });
    if (method === 'sendMessage') sent.push(body);
    if (method === 'getFile') return Response.json({ ok: true, result: { file_id: body.file_id, file_path: 'photos/p1.jpg', file_size: 1000 } });
    return Response.json({ ok: true, result: true });
  };
  const telegram = createTelegram(cfg, { fetchImpl, log: quiet });
  const bot = createBot({ store, claude, now: NOW, log: quiet });
  const poller = createTelegramPoller({ telegram, store, bot, log: quiet });
  let id = 100;
  const msg = (text, from = OWNER, extra = {}) => poller.handleUpdate({ update_id: ++id, message: Object.assign({ message_id: id, from: { id: from, first_name: 'L' }, chat: { id: from, type: 'private' }, text }, extra) });
  return { store, telegram, poller, sent, calls, msg, cfg };
}

test('messages become Telegram HTML: escaped, with *bold* as <b>', () => {
  assert.equal(toTelegramHtml('*Leave update* <script> & co'), '<b>Leave update</b> &lt;script&gt; &amp; co');
  assert.equal(markdownToChat('## Microbiology\n- **E. coli** grew\n* item'), '*Microbiology*\n- *E. coli* grew\n- item');
});

test('a malformed bot token is refused at start-up', () => {
  assert.ok(configProblems(loadConfig({ APP_PASSWORD: 'long-enough-pw', TELEGRAM_BOT_TOKEN: 'abc' })).some(p => /TELEGRAM_BOT_TOKEN/.test(p)));
  assert.equal(configProblems(loadConfig({ APP_PASSWORD: 'long-enough-pw', TELEGRAM_BOT_TOKEN: TOKEN })).length, 0);
});

test('without an owner, the bot tells the sender their ID and saves nothing', async () => {
  const t = await setup({ owner: '' });
  await t.msg('Sick leave today', 777888);
  assert.match(t.sent[0].text, /Your Telegram ID is 777888/);
  assert.equal((await t.store.listLeaves()).length, 0);
});

test('the owner can send leave; strangers are ignored', async () => {
  const t = await setup();
  await t.msg('Sick leave today', 999);
  assert.equal(t.sent.length, 0);
  await t.msg('Sick leave today');
  const recs = await t.store.listLeaves();
  assert.equal(recs.length, 1); assert.equal(recs[0].source, 'telegram'); assert.equal(recs[0].type, 'sick');
  assert.match(t.sent[0].text, /Saved as a draft: Sick leave 1 Dec 2026/);
  assert.equal(t.sent[0].parse_mode, 'HTML');
  assert.ok(t.calls.some(c => c.method === 'sendChatAction'));
});

test('slash commands work, with or without the bot name', async () => {
  const t = await setup();
  await t.msg('Permission today 9 to 11am');
  await t.msg('/balance@lulwa_hospital_bot');
  assert.match(t.sent.at(-1).text, /<b>Leave update · 1 Dec 2026<\/b>/);
  assert.match(t.sent.at(-1).text, /Permissions \(December\): 1 of 4 used, 3 left/);
  await t.msg('/papers');
  assert.match(t.sent.at(-1).text, /Permission on 1 Dec 2026, 9am–11am · draft/);
  await t.msg('/submit');
  assert.match(t.sent.at(-1).text, /Submitted 1 paper/);
});

test('undo only removes a draft sent from the same app', async () => {
  const t = await setup();
  await t.store.createLeave({ type: 'casual', start: '2026-12-03', end: '2026-12-03', days: 1, status: 'draft' }, 'whatsapp');
  await t.msg('/undo');
  assert.match(t.sent.at(-1).text, /no draft from Telegram/);
  await t.msg('Annual leave 20-24 Dec');
  await t.msg('/undo');
  assert.match(t.sent.at(-1).text, /Removed: Annual leave/);
  assert.deepEqual((await t.store.listLeaves()).map(r => r.source), ['whatsapp']);
});

test('certificate and annual days commands', async () => {
  const t = await setup();
  await t.msg('Sick leave 29 Nov');
  await t.msg('certificate');
  assert.match(t.sent.at(-1).text, /Certificate recorded for: Sick leave 29 Nov 2026/);
  assert.equal((await t.store.listLeaves())[0].certificate, true);
  await t.msg('/annual 21');
  assert.match(t.sent.at(-1).text, /Every 1 January now adds 21 annual leave days/);
  await t.msg('annual days 200');
  assert.match(t.sent.at(-1).text, /at most 120/);
  await t.msg('annual 3'); // ambiguous: treated as a leave message, never as a setting
  assert.equal((await t.store.getSetting('profile')).annualEntitlement, 21);
});

test('lab reports: text after LAB, or a photo, go to Claude', async () => {
  const seen = [];
  const claude = { parseLeave: async () => { throw new Error('unused'); }, readLab: async args => { seen.push(args); return { text: '## Microbiology\n- **E. coli** above 10^5 CFU/mL', truncated: false }; } };
  const t = await setup({ claude });
  await t.msg('LAB: Urine culture E. coli >100,000 CFU/mL, nitrofurantoin S');
  assert.match(seen[0].text, /^Urine culture/);
  assert.match(t.sent.at(-1).text, /<b>Microbiology<\/b>/);
  await t.msg(undefined, OWNER, { photo: [{ file_id: 'small', file_size: 100 }, { file_id: 'big', file_size: 900 }], caption: 'my culture' });
  assert.equal(seen[1].image.mediaType, 'image/jpeg');
  assert.equal(Buffer.from(seen[1].image.data, 'base64').toString(), 'fake-jpeg-bytes');
  assert.equal(seen[1].text, 'my culture');
  assert.ok(t.calls.some(c => c.method === 'getFile' && c.body.file_id === 'big'));
  assert.match(t.sent.at(-2).text, /Reading your lab report/);
});

test('without Claude, the lab reader explains what is missing', async () => {
  const t = await setup();
  await t.msg('lab: Haemoglobin 9.1 g/dL (ref 12-15), ferritin 6 ng/mL');
  assert.match(t.sent.at(-1).text, /needs Claude/);
});

test('polling moves the offset forward and never handles an update twice', async () => {
  const t = await setup();
  const upd = { update_id: 41, message: { message_id: 1, from: { id: OWNER }, chat: { id: OWNER, type: 'private' }, text: 'Sick leave today' } };
  t.telegram.api = async method => (method === 'getUpdates' ? [upd] : true);
  t.telegram.sendText = async () => {};
  assert.equal(await t.poller.pollOnce(0), 42);
  assert.equal(await t.store.getSetting('telegramOffset'), 42);
  await t.poller.pollOnce(0); // Telegram sends it again
  assert.equal((await t.store.listLeaves()).length, 1);
});

test('the daily reminder goes to Telegram when only Telegram is connected', async () => {
  const t = await setup();
  const cfg = Object.assign({}, t.cfg, { reminder: { time: '09:00', days: [0, 1, 2, 3, 4, 5, 6], enabled: true } });
  const s = createScheduler({ store: t.store, whatsapp: { configured: false }, telegram: t.telegram, cfg, now: NOW, log: quiet });
  const r = await s.tick();
  assert.deepEqual(r.to, ['Telegram']);
  assert.equal(String(t.sent[0].chat_id), String(OWNER));
  assert.match(t.sent[0].text, /<b>Manager’s Office · daily reminder<\/b>/);
});

test('"/annual 35" and "/annualleft 17" set up carry-over from Telegram', async () => {
  const t = await setup();
  await t.msg('/annual 35');
  assert.match(t.sent.at(-1).text, /Every 1 January now adds 35/);
  await t.msg('/annualleft 17');
  assert.match(t.sent.at(-1).text, /17 days left from today/);
  assert.match(t.sent.at(-1).text, /on 1 January 2027 you will have 52/);
  const p = await t.store.getSetting('profile');
  assert.deepEqual([p.annualEntitlement, p.annualBalance.left, p.annualBalance.date], [35, 17, '2026-12-01']);
  await t.msg('Annual leave 20-22 Dec');
  assert.match(t.sent.at(-1).text, /Annual leave left for 2026: 14 of 17 days/);
});
