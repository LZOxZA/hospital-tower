'use strict';
/* The AI desk agent: Claude reads each chat message and uses these tools on the hospital database
   (leave papers, balances, reminders). The loop runs here, on the server; Claude is called through the Messages API. */
const Core = require('../public/leave-core.js');
const R = require('./reminders');
const { getProfile } = require('./store');

const MAX_ROUNDS = 8;
const HISTORY_TURNS = 8;

const obj = (properties, description) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties, ...(description ? { description } : {}) });
const str = description => ({ type: 'string', description });
const num = description => ({ type: 'number', description });
const bool = description => ({ type: 'boolean', description });
const nullableNum = description => ({ anyOf: [{ type: 'number' }, { type: 'null' }], description });

const TOOLS = [
  { name: 'save_leave', strict: true,
    description: 'Save one leave or permission paper. It is saved as a draft unless the person clearly asked to submit it. Returns the saved paper and what is left of that kind of leave.',
    input_schema: obj({
      type: { type: 'string', enum: ['sick', 'annual', 'casual', 'permission'] },
      start: str('First day, YYYY-MM-DD'),
      end: str('Last day, YYYY-MM-DD (same as start for one day or a permission)'),
      days: num('Number of leave days, half days allowed; 0 for a permission'),
      time_from: str('Permission start time HH:MM (24-hour), or empty'),
      time_to: str('Permission end time HH:MM (24-hour), or empty'),
      note: str('Short reason in the person\'s words, or empty'),
      certificate: bool('Sick leave only: true if they said the medical certificate was handed in'),
      submit: bool('True only if the person asked to submit it now'),
    }) },
  { name: 'get_status', strict: true,
    description: 'Current balances (sick, annual with carry-over, casual, permissions this month), drafts not yet submitted, the manager\'s reminders, and upcoming personal reminders.',
    input_schema: obj({}) },
  { name: 'list_papers', strict: true,
    description: 'The latest leave and permission papers with their ids and status (draft, submitted, approved).',
    input_schema: obj({ limit: num('How many, 1 to 30') }) },
  { name: 'change_paper', strict: true,
    description: 'Change one paper by id (get ids from list_papers): submit it, mark it approved, record that its medical certificate was handed in, or delete it. Only delete when the person clearly asks.',
    input_schema: obj({ id: str('Paper id'), action: { type: 'string', enum: ['submit', 'mark_approved', 'certificate_in', 'delete'] } }) },
  { name: 'submit_all_drafts', strict: true, description: 'Submit every draft paper.', input_schema: obj({}) },
  { name: 'set_annual_leave', strict: true,
    description: 'Set annual leave: days added every 1 January, and/or the days left today (unused days then carry over each year). Use null for a value the person did not give.',
    input_schema: obj({ days_added_each_year: nullableNum('e.g. 35, or null'), days_left_today: nullableNum('e.g. 17, or null') }) },
  { name: 'add_reminder', strict: true,
    description: 'Set a reminder about anything at a local date and time; it is sent to the person\'s chat at that time. If no time was given, use 09:00. If no date was given, use the next time that hour comes.',
    input_schema: obj({
      text: str('What to remind them of, short, in their language'),
      due: str('Local date and time, YYYY-MM-DD HH:MM (24-hour)'),
      repeat: { type: 'string', enum: R.REPEATS, description: 'none, daily, workdays, weekly, monthly or yearly' },
    }) },
  { name: 'list_reminders', strict: true,
    description: 'Personal reminders with their ids, times and repeats.',
    input_schema: obj({ include_done: bool('Also list reminders already sent or cancelled') }) },
  { name: 'change_reminder', strict: true,
    description: 'Change one reminder by id (get ids from list_reminders): mark it done, cancel it, or move it to a new time.',
    input_schema: obj({ id: str('Reminder id'), action: { type: 'string', enum: ['done', 'cancel', 'reschedule'] }, new_due: str('For reschedule: YYYY-MM-DD HH:MM; otherwise empty') }) },
];

const SYSTEM = `You are the desk assistant of "Hospital Tower", working for one person: the hospital employee who owns this chat. They write to you on Telegram or WhatsApp, in English or Arabic (often Gulf dialect).

What you do:
- Leave and permissions: save what they tell you with save_leave. Their rules: sick leave 15 days a year, casual leave 4 days a year, permissions 4 a month (a permission is a few hours away during a work day), annual leave as set with set_annual_leave (unused annual leave carries over to the next year). Papers are saved as drafts; submit only when they ask (submit_all_drafts or change_paper). Mention when something goes over a limit, or when a sick leave still needs its medical certificate.
- Reminders about anything at all (appointments, calls, bills, medicine, tasks, birthdays): use add_reminder. Resolve words like "tomorrow", "next Sunday", "in 2 hours" against the current time given with each message. Repeats: daily, workdays, weekly, monthly, yearly.
- Questions about their papers, balances or reminders: look them up with the tools; never guess numbers.
- Lab results they paste: explain them plainly, with special care for microbiology (organism, whether the colony count is usually significant for that sample, S/I/R sensitivity, resistance flags such as ESBL or MRSA). Do not diagnose or choose treatment; say what to ask their doctor, and say clearly when something needs urgent care.
- Anything else: help briefly and kindly.

How to act:
- One message can hold several requests (for example a leave and a reminder): do all of them.
- If something essential is missing or ambiguous (which kind of leave, which reminder to cancel), ask one short question instead of guessing. Do not invent dates.
- Before deleting a paper or cancelling a reminder, be sure it is the one they mean; list first if needed.
- After using tools, confirm what you did with the exact dates and times.

How to write:
- Reply in the language and dialect they used. Short and warm, like a helpful colleague.
- Plain text for a chat app: no tables and no # headings. You may use *bold* for a few key words and "- " for short lists. Dates like "Tue 2 Dec, 10:00".`;

function createAgent({ store, claude, cfg, now = () => new Date(), log = console }) {
  if (!claude || !claude.create) return null;
  const effort = (cfg && cfg.claude && cfg.claude.agentEffort) || 'medium';
  const deepEffort = (cfg && cfg.claude && cfg.claude.thinkEffort) || 'high';
  const workDays = cfg && cfg.reminder ? cfg.reminder.days : [];

  async function balanceFor(type) {
    const [records, profile] = await Promise.all([store.listLeaves(), getProfile(store)]);
    const b = Core.balances(records, profile, now())[type];
    return { used: b.used, total: b.total, left: b.total - b.used, period: b.period, note: b.note || '' };
  }

  const run = {
    async save_leave(i, ctx) {
      const v = Core.validateRecord({ type: i.type, start: i.start, end: i.end, days: i.type === 'permission' ? 0 : i.days,
        timeFrom: i.time_from || '', timeTo: i.time_to || '', note: i.note, certificate: i.certificate, status: i.submit ? 'submitted' : 'draft' }, now());
      if (!v.ok) throw new Error(v.error);
      const rec = await store.createLeave(v.value, ctx.source);
      return { saved: Core.describe(rec), id: rec.id, status: rec.status, balance: await balanceFor(rec.type) };
    },
    async get_status() {
      const [records, profile, reminders] = await Promise.all([store.listLeaves(), getProfile(store), store.listReminders()]);
      const b = Core.balances(records, profile, now());
      const left = x => ({ used: x.used, total: x.total, left: x.total - x.used, note: x.note || undefined });
      return {
        balances: { sick: left(b.sick), annual: Object.assign(left(b.annual), { added_each_year: b.annual.perYear, carries_over: !!b.annual.carryOver }), casual: left(b.casual), permissions_this_month: left(b.permission) },
        drafts: records.filter(r => r.status === 'draft').map(r => Core.describe(r)),
        manager_reminders: Core.reminders(records, profile, now()).map(r => r.text),
        upcoming_reminders: reminders.slice(0, 10).map(R.describe),
      };
    },
    async list_papers(i) {
      const n = Math.max(1, Math.min(30, Math.round(Number(i.limit) || 10)));
      const recs = (await store.listLeaves()).slice().sort(Core.sortRecs).slice(0, n);
      return recs.map(r => ({ id: r.id, paper: Core.describe(r), status: r.status, certificate_handed_in: r.type === 'sick' ? !!r.certificate : undefined, note: r.note || undefined }));
    },
    async change_paper(i) {
      const rec = await store.getLeave(String(i.id));
      if (!rec) throw new Error('No paper has that id. Use list_papers to find it.');
      if (i.action === 'delete') { await store.deleteLeave(rec.id); return { deleted: Core.describe(rec) }; }
      const patch = i.action === 'submit' ? { status: 'submitted' } : i.action === 'mark_approved' ? { status: 'approved' } : { certificate: true };
      const up = await store.updateLeave(rec.id, patch);
      return { paper: Core.describe(up), status: up.status, certificate_handed_in: !!up.certificate };
    },
    async submit_all_drafts() {
      const done = await store.submitAllDrafts();
      return { submitted: done.map(r => Core.describe(r)) };
    },
    async set_annual_leave(i) {
      const profile = await getProfile(store); const next = Object.assign({}, profile);
      if (i.days_added_each_year != null) {
        const v = Number(i.days_added_each_year);
        if (!(v >= 0 && v <= Core.LIMITS.maxAnnual)) throw new Error(`Days added each year must be 0 to ${Core.LIMITS.maxAnnual}.`);
        next.annualEntitlement = v;
      }
      if (i.days_left_today != null) {
        const v = Core.validateAnnualBalance({ date: Core.toISO(now()), left: Number(i.days_left_today) });
        if (!v.ok) throw new Error(v.error);
        next.annualBalance = v.value;
      }
      await store.setSetting('profile', next);
      const a = Core.balances(await store.listLeaves(), next, now()).annual;
      return { added_each_year: a.perYear, left_now: a.total - a.used, carries_over: !!a.carryOver, on_next_1_january: a.carryOver ? a.total - a.used + a.perYear : a.perYear };
    },
    async add_reminder(i, ctx) {
      const v = R.validateReminder({ text: i.text, due: i.due, repeat: i.repeat }, now());
      if (!v.ok) throw new Error(v.error);
      const r = await store.createReminder(v.value, ctx.source);
      return { id: r.id, reminder: R.describe(r) };
    },
    async list_reminders(i) {
      return (await store.listReminders({ includeDone: !!i.include_done })).slice(0, 50).map(r => ({ id: r.id, reminder: R.describe(r), status: r.status }));
    },
    async change_reminder(i) {
      const r = await store.getReminder(String(i.id));
      if (!r) throw new Error('No reminder has that id. Use list_reminders to find it.');
      if (i.action === 'reschedule') {
        const d = R.parseLocal(i.new_due);
        if (!d) throw new Error('new_due must look like 2026-12-02 10:00.');
        if (d < now()) throw new Error('That new time has already passed.');
        const up = await store.updateReminder(r.id, { dueAt: d, status: 'pending' });
        return { reminder: R.describe(up), status: up.status };
      }
      const up = await store.updateReminder(r.id, { status: i.action === 'done' ? 'done' : 'cancelled' });
      return { reminder: R.describe(up), status: up.status };
    },
  };

  /* A plain record of each change a tool made, for "What I did". Built from the real results, not written by Claude. */
  function actionLine(name, input, out) {
    switch (name) {
      case 'save_leave': return `Saved ${out.saved} as ${out.status}`;
      case 'add_reminder': return `Set a reminder: ${out.reminder}`;
      case 'change_paper': return out.deleted ? `Deleted ${out.deleted}` : `${{ submit: 'Submitted', mark_approved: 'Marked approved', certificate_in: 'Recorded the certificate for' }[input.action] || 'Changed'} ${out.paper}`;
      case 'submit_all_drafts': return out.submitted.length ? `Submitted ${out.submitted.length} draft(s): ${out.submitted.join('; ')}` : 'Checked drafts: nothing to submit';
      case 'set_annual_leave': return `Annual leave: ${out.added_each_year} days added each 1 January, ${out.left_now} left now`;
      case 'change_reminder': return `${{ done: 'Marked done', cancel: 'Cancelled', reschedule: 'Moved' }[input.action] || 'Changed'} reminder: ${out.reminder}`;
      default: return null; // look-ups are not changes
    }
  }

  async function runTool(block, ctx) {
    const fn = run[block.name];
    if (!fn) return { type: 'tool_result', tool_use_id: block.id, content: `Unknown tool ${block.name}.`, is_error: true };
    try {
      const out = await fn(block.input || {}, ctx);
      const line = actionLine(block.name, block.input || {}, out);
      if (line && ctx.actions) ctx.actions.push(line);
      return { type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(out) };
    } catch (e) {
      return { type: 'tool_result', tool_use_id: block.id, content: `Error: ${e.message}`, is_error: true };
    }
  }

  function contextBlock(history, source) {
    const at = now();
    const lines = [`Now: ${at.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}, ${Core.pad(at.getHours())}:${Core.pad(at.getMinutes())} (local time, ${(cfg && cfg.timeZone) || 'server time'}; today is ${Core.toISO(at)}).`,
      `Chat app: ${source === 'telegram' ? 'Telegram' : 'WhatsApp'}.`];
    if (history.length) {
      lines.push('', 'Earlier in this chat (oldest first, for context only):');
      for (const h of history) lines.push(`Person: ${h.u}`, `You: ${h.a}`);
    }
    return lines.join('\n');
  }

  /* Answers one chat message: { reply, thinking }. thinking is the summary of Claude's reasoning (empty if none).
     deep: think harder (/think). Throws if Claude cannot be reached, so the caller can fall back. */
  async function answer(text, { source = 'telegram', deep = false, explain = false } = {}) {
    const history = (await store.getSetting('chatHistory', [])).slice(-HISTORY_TURNS);
    const explainLine = explain
      ? '\nShow your understanding: yes. Start your final reply with one line that begins exactly with "UNDERSTOOD:" and restates, in their language, everything they asked for, with the exact dates and times you worked out. Then a blank line, then your reply.'
      : '';
    const messages = [{ role: 'user', content: `${contextBlock(history, source)}${explainLine}\n\nNew message:\n${String(text).slice(0, 8000)}` }];
    const ctx = { source, actions: [] };
    let reply = '';
    const thoughts = [];
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const res = await claude.create({
        max_tokens: 16000,
        system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
        tools: TOOLS,
        // Claude always thinks before answering; "summarized" returns a readable summary of that thinking.
        thinking: { type: 'adaptive', display: 'summarized' },
        output_config: { effort: deep ? deepEffort : effort },
        messages,
      });
      for (const b of res.content) if (b.type === 'thinking' && b.thinking && b.thinking.trim()) thoughts.push(b.thinking.trim());
      if (res.stop_reason === 'refusal') { reply = 'Sorry, I can’t help with that one. Try asking another way.'; break; }
      messages.push({ role: 'assistant', content: res.content });
      const calls = res.content.filter(b => b.type === 'tool_use');
      if (res.stop_reason === 'tool_use' && calls.length) {
        const results = [];
        for (const c of calls) results.push(await runTool(c, ctx));
        messages.push({ role: 'user', content: results });
        continue;
      }
      if (res.stop_reason === 'pause_turn') continue;
      reply = res.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
      if (res.stop_reason === 'max_tokens') reply += '\n\n(I had to stop there. Ask me to continue.)';
      break;
    }
    if (!reply) reply = 'I worked on that but could not finish. Please send it again in a shorter form.';
    // Separate the "UNDERSTOOD:" line from the reply (and drop it if Claude wrote one unasked).
    let understood = '';
    const m = /^\s*\**UNDERSTOOD:?\**:?\s*([\s\S]*?)(?:\n\s*\n|$)([\s\S]*)$/i.exec(reply);
    if (m) {
      const rest = m[2].trim();
      if (rest) { understood = m[1].trim(); reply = rest; } else reply = m[1].trim(); // only one paragraph: it is the reply
    }
    const trimmed = s => (s.length > 600 ? s.slice(0, 597) + '…' : s);
    await store.setSetting('chatHistory', history.concat({ u: trimmed(String(text)), a: trimmed(reply) }).slice(-HISTORY_TURNS));
    return { reply, thinking: thoughts.join('\n\n'), understood, actions: ctx.actions };
  }

  return { answer, tools: TOOLS, run };
}

module.exports = { createAgent, TOOLS, SYSTEM };
