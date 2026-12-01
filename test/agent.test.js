'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadConfig } = require('../src/config');
const { createFileStore } = require('../src/store');
const { createAgent, TOOLS } = require('../src/agent');
const { createBot } = require('../src/bot');
const { createScheduler } = require('../src/scheduler');
const R = require('../src/reminders');

const NOW = () => new Date(2026, 11, 1, 10, 0); // Tue 1 Dec 2026, 10:00
const quiet = { info() {}, warn() {}, error() {} };

async function freshStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-ag-'));
  return createFileStore({ file: path.join(dir, 's.json') });
}
/* A stand-in for Claude: returns the scripted responses in order and records every request. */
function fakeClaude(script) {
  const requests = [];
  return { requests, create: async params => { requests.push(JSON.parse(JSON.stringify(params))); const next = script.shift(); if (next instanceof Error) throw next; return next; } };
}
const toolUse = (id, name, input) => ({ type: 'tool_use', id, name, input });
const reply = text => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] });

test('every tool is strict, with closed object schemas', () => {
  for (const t of TOOLS) {
    assert.equal(t.strict, true, t.name);
    assert.equal(t.input_schema.additionalProperties, false, t.name);
    assert.deepEqual(t.input_schema.required.sort(), Object.keys(t.input_schema.properties).sort(), t.name);
  }
});

test('one message, two jobs: the agent saves a leave and sets a reminder, then confirms', async () => {
  const store = await freshStore();
  const claude = fakeClaude([
    { stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 'sig' },
      toolUse('t1', 'save_leave', { type: 'sick', start: '2026-12-02', end: '2026-12-02', days: 1, time_from: '', time_to: '', note: 'flu', certificate: false, submit: false }),
      toolUse('t2', 'add_reminder', { text: 'Hand in the medical certificate', due: '2026-12-03 09:00', repeat: 'none' })] },
    reply('Done: sick leave for **Wed 2 Dec** saved as a draft, and I will remind you on Thu 3 Dec, 09:00.'),
  ]);
  const agent = createAgent({ store, claude, cfg: loadConfig({ TZ: 'UTC' }), now: NOW, log: quiet });
  const out = await agent.answer('sick tomorrow with flu, remind me thursday morning about the certificate', { source: 'telegram' });
  assert.match(out.reply, /saved as a draft/);
  assert.deepEqual(out.actions, ['Saved Sick leave 2 Dec 2026 (1 day) as draft', 'Set a reminder: Thu 3 Dec, 09:00 · Hand in the medical certificate']);
  const [leave] = await store.listLeaves();
  assert.deepEqual([leave.type, leave.start, leave.status, leave.source], ['sick', '2026-12-02', 'draft', 'telegram']);
  const [rem] = await store.listReminders();
  assert.deepEqual([rem.text, rem.due, rem.source], ['Hand in the medical certificate', '2026-12-03 09:00', 'telegram']);
  // second request: the assistant turn is passed back unchanged (thinking included), then both tool results
  const second = claude.requests[1];
  assert.equal(second.messages[1].role, 'assistant');
  assert.equal(second.messages[1].content[0].type, 'thinking');
  assert.deepEqual(second.messages[2].content.map(r => r.tool_use_id), ['t1', 't2']);
  assert.match(second.messages[2].content[0].content, /"balance":\{"used":1,"total":15,"left":14/);
  // request shape
  const first = claude.requests[0];
  assert.equal(first.tool_choice, undefined);
  assert.equal(first.output_config.effort, 'medium');
  assert.equal(first.system[0].cache_control.type, 'ephemeral');
  assert.match(first.messages[0].content, /Now: Tuesday,? 1 December 2026, 10:00/);
  // the exchange is remembered for the next message
  assert.equal((await store.getSetting('chatHistory'))[0].u.startsWith('sick tomorrow'), true);
});

test('a tool error goes back to Claude as an error result, so it can correct itself', async () => {
  const store = await freshStore();
  const claude = fakeClaude([
    { stop_reason: 'tool_use', content: [toolUse('a', 'add_reminder', { text: 'Call mum', due: '2026-11-30 09:00', repeat: 'none' })] },
    { stop_reason: 'tool_use', content: [toolUse('b', 'add_reminder', { text: 'Call mum', due: '2026-12-01 19:00', repeat: 'none' })] },
    reply('I will remind you today at 19:00.'),
  ]);
  const agent = createAgent({ store, claude, cfg: loadConfig({}), now: NOW, log: quiet });
  await agent.answer('remind me to call mum at 7pm', { source: 'telegram' });
  const res = claude.requests[1].messages[2].content[0];
  assert.equal(res.is_error, true);
  assert.match(res.content, /already passed/);
  assert.equal((await store.listReminders()).length, 1);
});

test('the agent can cancel a reminder it looks up, and set annual leave', async () => {
  const store = await freshStore();
  const r = await store.createReminder({ text: 'Gym', dueAt: new Date(2026, 11, 2, 18, 0), repeat: 'weekly' }, 'web');
  const claude = fakeClaude([
    { stop_reason: 'tool_use', content: [toolUse('l', 'list_reminders', { include_done: false })] },
    { stop_reason: 'tool_use', content: [toolUse('c', 'change_reminder', { id: r.id, action: 'cancel', new_due: '' }), toolUse('s', 'set_annual_leave', { days_added_each_year: 35, days_left_today: 17 })] },
    reply('Cancelled the gym reminder. Annual leave: 17 left now, 52 on 1 January.'),
  ]);
  const agent = createAgent({ store, claude, cfg: loadConfig({}), now: NOW, log: quiet });
  await agent.answer('stop the gym reminder. also I have 17 annual days left and get 35 a year', { source: 'whatsapp' });
  assert.equal((await store.getReminder(r.id)).status, 'cancelled');
  const annual = JSON.parse(claude.requests[2].messages[4].content[1].content);
  assert.deepEqual([annual.left_now, annual.on_next_1_january], [17, 52]);
});

test('the bot answers exact commands itself and sends everything else to the agent', async () => {
  const store = await freshStore();
  const claude = fakeClaude([reply('Hello! How can I help?')]);
  const agent = createAgent({ store, claude, cfg: loadConfig({}), now: NOW, log: quiet });
  const bot = createBot({ store, claude, agent, now: NOW, log: quiet });
  assert.match(await bot.handle('/balance', { source: 'telegram' }), /Leave update/);
  assert.equal(claude.requests.length, 0);
  assert.equal(await bot.handle('good morning', { source: 'telegram' }), 'Hello! How can I help?');
  assert.equal(claude.requests.length, 1);
});

test('if Claude cannot be reached, "remind me ..." still works with the built-in reader', async () => {
  const store = await freshStore();
  const claude = fakeClaude([new Error('network down')]);
  const agent = createAgent({ store, claude, cfg: loadConfig({}), now: NOW, log: quiet });
  const bot = createBot({ store, claude, agent, now: NOW, log: quiet });
  assert.match(await bot.handle('remind me to call the bank tomorrow at 10', { source: 'telegram' }), /Reminder set: Wed 2 Dec, 10:00 · Call the bank/);
  assert.match(await bot.handle('/reminders'), /Call the bank/);
});

test('reminders are sent once at their time, and repeating ones move to the next time', async () => {
  const store = await freshStore();
  await store.createReminder({ text: 'Call the bank', dueAt: new Date(2026, 11, 1, 10, 0), repeat: 'none' }, 'web');
  await store.createReminder({ text: 'Take medicine', dueAt: new Date(2026, 11, 1, 9, 30), repeat: 'daily' }, 'web');
  await store.createReminder({ text: 'Later today', dueAt: new Date(2026, 11, 1, 18, 0), repeat: 'none' }, 'web');
  const sent = [];
  let fail = false;
  const telegram = { configured: true, ownerSet: true, ownerId: '1', sendText: async (id, t) => { if (fail) throw new Error('offline'); sent.push(t); } };
  const cfg = loadConfig({ REMINDER_TIME: '16:00' });
  let clock = new Date(2026, 11, 1, 10, 0, 30);
  const s = createScheduler({ store, telegram, cfg, now: () => clock, log: quiet });
  await s.tick();
  assert.equal(sent.length, 2);
  assert.match(sent[0], /Reminder:\* Take medicine\n\(Next time: Wed 2 Dec, 09:30, every day\.\)/);
  assert.match(sent[1], /Reminder:\* Call the bank$/);
  await s.tick();
  assert.equal(sent.length, 2); // nothing sent twice
  const all = await store.listReminders({ includeDone: true });
  assert.equal(all.find(r => r.text === 'Call the bank').status, 'done');
  assert.equal(all.find(r => r.text === 'Take medicine').due, '2026-12-02 09:30');
  // a failed send is retried later, not every minute
  fail = true; clock = new Date(2026, 11, 1, 18, 0, 10);
  await s.tick(); assert.equal((await store.getReminder(all.find(r => r.text === 'Later today').id)).status, 'pending');
  fail = false; clock = new Date(2026, 11, 1, 18, 5);
  await s.tick(); assert.equal(sent.filter(t => /Later today/.test(t)).length, 0);
  clock = new Date(2026, 11, 1, 18, 11);
  await s.tick(); assert.equal(sent.filter(t => /Later today/.test(t)).length, 1);
});

test('the daily summary lists the reminders still to come today', async () => {
  const store = await freshStore();
  await store.createReminder({ text: 'Pick up the kids', dueAt: new Date(2026, 11, 1, 17, 30), repeat: 'none' }, 'web');
  const sent = [];
  const telegram = { configured: true, ownerSet: true, ownerId: '1', sendText: async (id, t) => sent.push(t) };
  const s = createScheduler({ store, telegram, cfg: loadConfig({ REMINDER_TIME: '16:00' }), now: () => new Date(2026, 11, 1, 16, 0), log: quiet });
  await s.tick();
  assert.match(sent[0], /Still to come today\*\n- 17:30 Pick up the kids/);
});

test('repeats: month ends and work days', () => {
  assert.equal(R.localString(R.nextDue(new Date(2026, 0, 31, 9, 0), 'monthly', new Date(2026, 0, 31, 9, 1))), '2026-02-28 09:00');
  assert.equal(R.localString(R.nextDue(new Date(2026, 11, 4, 9, 0), 'workdays', new Date(2026, 11, 4, 9, 1), [0, 1, 2, 3, 4])), '2026-12-06 09:00');
  assert.equal(R.nextDue(new Date(2026, 11, 4, 9, 0), 'none', new Date()), null);
});

test('the built-in reader understands relative times and keeps the words after "remind me"', () => {
  const now = NOW();
  const p = m => R.parseReminderMessage(m, now);
  assert.deepEqual(p('remind me to drink water in 5 minutes'), { text: 'Drink water', due: '2026-12-01 10:05', repeat: 'none' });
  assert.deepEqual(p('ذكرني بعد ساعتين اتصل بأمي'), { text: 'اتصل بأمي', due: '2026-12-01 12:00', repeat: 'none' });
  assert.deepEqual(p('remind me tomorrow at 10 to call the bank'), { text: 'Call the bank', due: '2026-12-02 10:00', repeat: 'none' });
  assert.equal(p('remind me at 3 to pick up the kids').due, '2026-12-01 15:00');
  assert.equal(p('remind me at 05:30 to pray').due, '2026-12-02 05:30');
  assert.equal(p('good morning'), null);
});

test('requests ask for a readable thinking summary; THINK uses the higher effort', async () => {
  const store = await freshStore();
  const claude = fakeClaude([reply('Fine.'), reply('Fine.')]);
  const agent = createAgent({ store, claude, cfg: loadConfig({}), now: NOW, log: quiet });
  await agent.answer('hello');
  await agent.answer('hello', { deep: true });
  assert.deepEqual(claude.requests[0].thinking, { type: 'adaptive', display: 'summarized' });
  assert.equal(claude.requests[0].output_config.effort, 'medium');
  assert.equal(claude.requests[1].output_config.effort, 'high');
  assert.doesNotMatch(claude.requests[0].messages[0].content, /UNDERSTOOD/);
});

test('THINK shows what was understood, the thinking summary and the real changes, then the answer', async () => {
  const store = await freshStore();
  const claude = fakeClaude([
    { stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: 'They want **annual leave** after New Year, so 3-5 Jan uses the new balance.', signature: 's' },
      toolUse('t1', 'save_leave', { type: 'annual', start: '2027-01-03', end: '2027-01-05', days: 3, time_from: '', time_to: '', note: '', certificate: false, submit: false })] },
    reply('UNDERSTOOD: You asked to take annual leave from Sun 3 Jan to Tue 5 Jan 2027.\n\nDone, saved as a draft. You will have 49 days left after it.'),
  ]);
  const agent = createAgent({ store, claude, cfg: loadConfig({}), now: NOW, log: quiet });
  const bot = createBot({ store, claude, agent, now: NOW, log: quiet });
  const out = await bot.handle('/think annual leave 3 to 5 Jan', { source: 'telegram' });
  assert.match(claude.requests[0].messages[0].content, /begins exactly with "UNDERSTOOD:"/);
  assert.match(claude.requests[0].messages[0].content, /New message:\nannual leave 3 to 5 Jan$/);
  assert.match(out, /^📝 \*What I understood\*\nYou asked to take annual leave from Sun 3 Jan to Tue 5 Jan 2027\./);
  assert.match(out, /💭 \*How I thought about it\*\nThey want \*annual leave\* after New Year/);
  assert.match(out, /✅ \*What I did\*\n- Saved Annual leave 3 Jan → 5 Jan 2027 \(3 days\) as draft/);
  assert.match(out, /💬 \*My answer\*\nDone, saved as a draft\./);
  assert.doesNotMatch(out, /UNDERSTOOD:/);
});

test('THINKING ON shows explanations with every answer, in Arabic when the message is Arabic', async () => {
  const store = await freshStore();
  const claude = fakeClaude([{ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: 'Casual leave tomorrow.', signature: 's' }, { type: 'text', text: 'UNDERSTOOD: إجازة عارضة بكرة\n\nتم.' }] }]);
  const agent = createAgent({ store, claude, cfg: loadConfig({}), now: NOW, log: quiet });
  const bot = createBot({ store, claude, agent, now: NOW, log: quiet });
  assert.match(await bot.handle('/thinking'), /Explanations are OFF/);
  assert.match(await bot.handle('thinking on'), /what I understood/);
  const out = await bot.handle('اجازة عارضة بكرة', { source: 'telegram' });
  assert.match(out, /📝 \*ما فهمته منك\*\nإجازة عارضة بكرة/);
  assert.match(out, /💭 \*كيف فكرت\*/);
  assert.match(out, /💬 \*الرد\*\nتم\.$/);
  assert.match(await bot.handle('/think'), /Send THINK followed by your question/);
  await bot.handle('thinking off');
  assert.equal((await store.getSetting('prefs')).showThinking, false);
});
