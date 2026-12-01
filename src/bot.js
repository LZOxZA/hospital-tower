'use strict';
/* The chat desk for WhatsApp and Telegram: you write your leave or a command,
   it saves the paper, answers with your balance, and reads lab reports. */
const Core = require('../public/leave-core.js');
const { getProfile } = require('./store');
const R = require('./reminders');

const HELP = [
  '*Hospital Tower · your desk*',
  'Write to me in your own words, in English or Arabic: your leave, a reminder, or a question.',
  '- Remind me to call the bank tomorrow at 10',
  '- Remind me to take my medicine every day at 8pm',
  '- ذكرني بموعد الأسنان يوم ٥ ديسمبر الساعة ٤',
  '- Sick leave today and tomorrow',
  '- Permission 3 Dec 9 to 11am',
  '- Annual leave 20-24 Dec',
  '- اجازة عارضة بكرة',
  '',
  'Commands:',
  '- BALANCE: what is left, and reminders',
  '- PAPERS: your latest papers',
  '- REMINDERS: your upcoming reminders',
  '- SUBMIT: submit every draft',
  '- UNDO: remove the last draft you sent here',
  '- CERTIFICATE: mark your sick leave certificate as handed in',
  '- ANNUAL DAYS 35: days added to your annual leave every 1 January',
  '- ANNUAL LEFT 17: how many annual leave days you have left today (unused days then carry over each year)',
  '- LAB followed by your report: explain lab results (on Telegram you can also send a photo of the report)',
  '- THINK followed by a question: I think harder, and show what I understood, how I reasoned and what I did',
  '- THINKING ON / THINKING OFF: show or hide that with every answer',
  '- HELP: this message',
  '(On Telegram, commands also work with a slash: /balance, /papers, /submit …)',
].join('\n');

/* "/balance@my_bot" (Telegram) and "BALANCE." both become "balance". */
function norm(s) {
  let t = String(s || '').trim().toLowerCase();
  if (t.startsWith('/')) t = t.slice(1).replace(/^(\S+)@\S+/, '$1');
  return t.replace(/[.!؟?]+$/, '');
}
const APP_NAME = { whatsapp: 'WhatsApp', telegram: 'Telegram' };
const CMD = {
  help: /^(help|\?|start|hi|hello|مساعدة|مرحبا|هلا)$/,
  balance: /^(balance|status|update|report|رصيد|رصيدي|الرصيد|تحديث)$/,
  papers: /^(papers|my papers|list|history|اوراقي|أوراقي|طلباتي)$/,
  reminders: /^(reminders|my reminders|تذكيراتي|التذكيرات)$/,
  thinkingOn: /^(thinking on|show thinking|show reasoning|explain on|explanations on|understanding on|اظهر التفكير|أظهر التفكير|اشرح لي)$/,
  thinkingOff: /^(thinking off|hide thinking|hide reasoning|explain off|explanations off|understanding off|اخف التفكير|أخف التفكير|اخفي التفكير|بدون شرح)$/,
  thinkingAsk: /^(thinking|explain|التفكير)$/,
  thinkAlone: /^(think|فكر|فكّر)$/,
  think: /^(?:\/?think(?:@\S+)?|فكر|فكّر)\s*[:,-]?\s+([\s\S]{2,})$/i,
  submit: /^(submit|submit all|send|قدم|قدّم|ارسل|أرسل|تقديم)$/,
  undo: /^(undo|cancel|delete last|تراجع|الغاء|إلغاء)$/,
  certificate: /^(certificate|certificate in|cert|شهادة|التقرير|تقرير)$/,
  annual: /^(?:annual days|set annual|annual leave days)\s+(\d{1,3}(?:\.5)?)$/,
  annualSlash: /^\/annual(?:@\S+)?\s+(\d{1,3}(?:\.5)?)$/i,
  annualLeft: /^(?:annual left|annualleft|annual balance|رصيد سنوي|المتبقي سنوي)\s+(\d{1,3}(?:\.5)?)$/,
  lab: /^(?:lab|تحليل|تحاليل)\s*[:\-]?\s*([\s\S]{20,})$/i,
};

/* Claude writes lab answers in Markdown; chat apps get *bold* headings and bullet lines. */
/* The explanation shown before an answer when THINKING is on, or for THINK:
   what Claude understood, a summary of its thinking, and the changes it really made. */
function shorten(text, max) {
  let s = markdownToChat(text).replace(/\n{3,}/g, '\n\n');
  if (s.length > max) { const cut = s.lastIndexOf('. ', max); s = s.slice(0, cut > max / 2 ? cut + 1 : max) + ' …'; }
  return s;
}
function explainBlocks({ understood, thinking, actions }, message, max = 1200) {
  const ar = /[\u0600-\u06FF]/.test(String(message));
  const T = ar ? { u: '📝 *ما فهمته منك*', t: '💭 *كيف فكرت*', d: '✅ *ما قمت به*', a: '💬 *الرد*' }
               : { u: '📝 *What I understood*', t: '💭 *How I thought about it*', d: '✅ *What I did*', a: '💬 *My answer*' };
  const parts = [];
  if (understood) parts.push(`${T.u}\n${shorten(understood, 600)}`);
  if (thinking) parts.push(`${T.t}\n${shorten(thinking, max)}`);
  if (actions && actions.length) parts.push(`${T.d}\n${actions.map(a => '- ' + a).join('\n')}`);
  return parts.length ? parts.join('\n\n') + `\n\n${T.a}\n` : '';
}

function markdownToChat(md) {
  return String(md)
    .replace(/^#{1,4}\s+(.+)$/gm, '*$1*')
    .replace(/\*\*([^*\n]+)\*\*/g, '*$1*')
    .replace(/^\s*[*•]\s+/gm, '- ')
    .trim();
}

function createBot({ store, claude, agent = null, version = '', now = () => new Date(), log = console }) {
  async function parse(text) {
    const at = now();
    if (claude) {
      try { return { parsed: await claude.parseLeave(text, at), by: 'claude' }; }
      catch (e) { log.warn('[bot] Claude could not read the message; using the built-in reader.', e.message); }
    }
    return { parsed: Core.normalizeParsed(Core.parseMessage(text, at), at), by: 'local' };
  }

  /* Lab reports: text, or an image { mediaType, data(base64) }. */
  async function readLab({ text = '', image = null } = {}) {
    if (!claude) return 'The lab reader needs Claude. Add your Claude API key on the website: 4th floor, Claude AI card.';
    try {
      const r = await claude.readLab({ text: text.slice(0, 30000), image });
      return markdownToChat(r.text) + (r.truncated ? '\n\n(The explanation was cut short. Send a shorter part of the report.)' : '') +
        '\n\nFor understanding only. Your doctor decides on treatment.';
    } catch (e) {
      log.warn('[bot] lab reading failed:', e.message);
      return 'I could not read that report right now. Try again in a minute, or send a clearer photo.';
    }
  }

  async function papersText() {
    const recs = (await store.listLeaves()).slice().sort(Core.sortRecs).slice(0, 10);
    if (!recs.length) return 'No papers yet. Send your first leave, for example "Sick leave today".';
    return '*Your latest papers*\n' + recs.map(r => `- ${Core.describe(r)} · ${r.status}${r.type === 'sick' && !r.certificate ? ' · certificate not in' : ''}`).join('\n');
  }

  /* Returns the reply text for one incoming message from the owner. source: 'whatsapp' or 'telegram'. */
  async function handle(text, { source = 'whatsapp' } = {}) {
    const t = norm(text);
    if (!t) return 'I can read text messages and, on Telegram, photos of lab reports. Send HELP to see what I understand.';
    if (CMD.thinkingOn.test(t) || CMD.thinkingOff.test(t)) {
      const on = CMD.thinkingOn.test(t);
      await store.setSetting('prefs', Object.assign({}, await store.getSetting('prefs', {}), { showThinking: on }));
      if (!agent) return 'This needs the AI agent. Add your Claude API key on the website first: 4th floor, Claude AI card.';
      return on ? 'From now on, before each answer I will show what I understood, how I thought about it, and what I did. Send THINKING OFF to hide it.'
                : 'OK, I will only show my answers. Send THINKING ON to see what I understood and how I thought again.';
    }
    if (CMD.thinkingAsk.test(t)) {
      const on = !!(await store.getSetting('prefs', {})).showThinking;
      return `Explanations are ${on ? 'ON' : 'OFF'}. Send THINKING ${on ? 'OFF to hide' : 'ON to show'} what I understood and how I thought before each answer. For one careful answer, send THINK followed by your question.`;
    }
    if (CMD.thinkAlone.test(t)) return 'Send THINK followed by your question, for example: /think should I take my annual leave before or after the new year?';
    if (CMD.help.test(t)) return HELP + (version ? `\n\nVersion ${version}${agent ? ' · AI agent on' : ' · AI agent off (add your Claude key on the website, 4th floor)'}` : '');
    if (CMD.balance.test(t)) {
      const [records, profile] = await Promise.all([store.listLeaves(), getProfile(store)]);
      return Core.updateText(records, profile, now());
    }
    if (CMD.papers.test(t)) return papersText();
    if (CMD.reminders.test(t)) {
      const list = await store.listReminders();
      return list.length ? '*Your reminders*\n' + list.slice(0, 15).map(r => '- ' + R.describe(r)).join('\n') : 'No reminders yet. Try: "Remind me to call the bank tomorrow at 10".';
    }
    if (CMD.submit.test(t)) {
      const done = await store.submitAllDrafts();
      if (!done.length) return 'Nothing to submit. Every paper is already submitted.';
      return `Submitted ${done.length} ${done.length === 1 ? 'paper' : 'papers'}:\n` + done.map(r => '- ' + Core.describe(r)).join('\n');
    }
    if (CMD.undo.test(t)) {
      const last = await store.lastDraftFrom(source);
      if (!last) return `There is no draft from ${APP_NAME[source] || 'this chat'} to remove.`;
      await store.deleteLeave(last.id);
      return `Removed: ${Core.describe(last)}.`;
    }
    if (CMD.certificate.test(t)) {
      const today = Core.toISO(now());
      const sick = (await store.listLeaves()).filter(r => r.type === 'sick' && !r.certificate && r.start <= today).sort(Core.sortRecs)[0];
      if (!sick) return 'Every sick leave already has its certificate handed in.';
      await store.updateLeave(sick.id, { certificate: true });
      return `Certificate recorded for: ${Core.describe(sick)}.`;
    }
    let m;
    if ((m = CMD.annual.exec(t) || CMD.annualSlash.exec(String(text).trim()))) {
      const days = Number(m[1]);
      if (days > Core.LIMITS.maxAnnual) return `Annual leave can be at most ${Core.LIMITS.maxAnnual} days a year.`;
      await store.setSetting('profile', Object.assign({}, await getProfile(store), { annualEntitlement: days }));
      return `Every 1 January now adds ${Core.fmtNum(days)} annual leave days.`;
    }
    if ((m = CMD.annualLeft.exec(t))) {
      const v = Core.validateAnnualBalance({ date: Core.toISO(now()), left: Number(m[1]) });
      if (!v.ok) return v.error;
      const profile = Object.assign({}, await getProfile(store), { annualBalance: v.value });
      await store.setSetting('profile', profile);
      const per = Core.balances([], profile, now()).annual.perYear;
      return `Annual leave: ${Core.fmtNum(v.value.left)} days left from today. Unused days carry over, and every 1 January adds ${Core.fmtNum(per)}, so on 1 January ${now().getFullYear() + 1} you will have ${Core.fmtNum(v.value.left + per)} if you take none before then.`;
    }
    if ((m = CMD.lab.exec(String(text).trim().replace(/^\/lab(@\S+)?/i, 'lab')))) return readLab({ text: m[1] });
    if (/^(lab|تحليل|تحاليل)$/.test(t)) return 'Send LAB followed by the report text, or on Telegram send a photo of the report.';

    // Everything else goes to the AI agent, which can save papers, set reminders and answer questions.
    const deep = CMD.think.exec(String(text).trim());
    if (deep && !agent) return 'Deep thinking needs the AI agent. Add your Claude API key on the website first: 4th floor, Claude AI card.';
    if (agent) {
      try {
        const show = !!deep || !!(await store.getSetting('prefs', {})).showThinking;
        const r = await agent.answer(deep ? deep[1] : text, { source, deep: !!deep, explain: show });
        return (show ? explainBlocks(r, text, deep ? 2000 : 1200) : '') + markdownToChat(r.reply);
      }
      catch (e) { log.warn('[bot] the AI agent could not answer; using the built-in readers.', e.message); }
    }
    const rem = R.parseReminderMessage(text, now());
    if (rem) {
      const v = R.validateReminder(rem, now());
      if (!v.ok) return `I could not set that reminder: ${v.error}`;
      const r = await store.createReminder(v.value, source);
      return `Reminder set: ${R.describe(r)}.\nSend REMINDERS to see them all.`;
    }

    const { parsed } = await parse(text);
    if (!parsed || parsed.type === 'unknown') {
      return 'I could not tell which kind of leave that is. Try for example "Sick leave today" or "Permission tomorrow 9 to 11am". Send HELP for more.';
    }
    const check = Core.validateRecord(Object.assign({}, parsed, { status: 'draft' }), now());
    if (!check.ok) return `I could not save that: ${check.error}`;
    const rec = await store.createLeave(check.value, source);
    const [records, profile] = await Promise.all([store.listLeaves(), getProfile(store)]);
    const b = Core.balances(records, profile, now())[rec.type];
    const left = Math.max(0, b.total - b.used);
    const balanceLine = rec.type === 'permission'
      ? `Permissions left for ${b.period}: ${left} of ${b.total}.`
      : `${Core.TYPES[rec.type]} left for ${b.period}: ${Core.fmtNum(left)} of ${Core.fmtNum(b.total)} days.`;
    const over = b.used > b.total ? `\nThis goes over your ${Core.TYPES[rec.type].toLowerCase()} limit.` : '';
    const cert = rec.type === 'sick' && !rec.certificate ? '\nRemember to hand in the medical certificate (reply CERTIFICATE when you have).' : '';
    return `Saved as a draft: ${Core.describe(rec)}.\n${balanceLine}${over}${cert}\nReply SUBMIT to submit it, or UNDO to remove it.`;
  }

  return { handle, readLab, HELP };
}

module.exports = { createBot, HELP, markdownToChat, explainBlocks };
