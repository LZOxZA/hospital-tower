'use strict';
/* The WhatsApp bot: you text your leave or a command, it saves the paper and replies with your balance. */
const Core = require('../public/leave-core.js');
const { getProfile } = require('./store');

const HELP = [
  '*Hospital Tower · WhatsApp desk*',
  'Send your leave in your own words, in English or Arabic:',
  '- Sick leave today and tomorrow',
  '- Permission 3 Dec 9 to 11am',
  '- Annual leave 20-24 Dec',
  '- اجازة عارضة بكرة',
  '',
  'Commands:',
  '- BALANCE: your balances and reminders',
  '- SUBMIT: submit every draft',
  '- UNDO: remove the last draft you sent here',
  '- HELP: this message',
].join('\n');

const norm = s => String(s || '').trim().toLowerCase().replace(/[.!؟?]+$/, '');
const CMD = {
  help: /^(help|\?|start|hi|hello|مساعدة|مرحبا|هلا)$/,
  balance: /^(balance|status|update|report|رصيد|رصيدي|الرصيد|تحديث)$/,
  submit: /^(submit|submit all|send|قدم|قدّم|ارسل|أرسل|تقديم)$/,
  undo: /^(undo|cancel|delete last|تراجع|الغاء|إلغاء)$/,
};

function createBot({ store, claude, now = () => new Date(), log = console }) {
  async function parse(text) {
    const at = now();
    if (claude) {
      try { return { parsed: await claude.parseLeave(text, at), by: 'claude' }; }
      catch (e) { log.warn('[bot] Claude could not read the message; using the built-in reader.', e.message); }
    }
    return { parsed: Core.normalizeParsed(Core.parseMessage(text, at), at), by: 'local' };
  }

  /* Returns the reply text for one incoming message from the owner. */
  async function handle(text) {
    const t = norm(text);
    if (!t) return 'I can only read text messages. Send HELP to see what I understand.';
    if (CMD.help.test(t)) return HELP;
    if (CMD.balance.test(t)) {
      const [records, profile] = await Promise.all([store.listLeaves(), getProfile(store)]);
      return Core.updateText(records, profile, now());
    }
    if (CMD.submit.test(t)) {
      const done = await store.submitAllDrafts();
      if (!done.length) return 'Nothing to submit. Every paper is already submitted.';
      return `Submitted ${done.length} ${done.length === 1 ? 'paper' : 'papers'}:\n` + done.map(r => '- ' + Core.describe(r)).join('\n');
    }
    if (CMD.undo.test(t)) {
      const last = await store.lastWhatsAppDraft();
      if (!last) return 'There is no draft from WhatsApp to remove.';
      await store.deleteLeave(last.id);
      return `Removed: ${Core.describe(last)}.`;
    }
    const { parsed } = await parse(text);
    if (!parsed || parsed.type === 'unknown') {
      return 'I could not tell which kind of leave that is. Try for example "Sick leave today" or "Permission tomorrow 9 to 11am". Send HELP for more.';
    }
    const check = Core.validateRecord(Object.assign({}, parsed, { status: 'draft' }), now());
    if (!check.ok) return `I could not save that: ${check.error}`;
    const rec = await store.createLeave(check.value, 'whatsapp');
    const [records, profile] = await Promise.all([store.listLeaves(), getProfile(store)]);
    const b = Core.balances(records, profile, now())[rec.type];
    const left = Math.max(0, b.total - b.used);
    const balanceLine = rec.type === 'permission'
      ? `Permissions left for ${b.period}: ${left} of ${b.total}.`
      : `${Core.TYPES[rec.type]} left for ${b.period}: ${Core.fmtNum(left)} of ${Core.fmtNum(b.total)} days.`;
    const over = b.used > b.total ? `\nThis goes over your ${Core.TYPES[rec.type].toLowerCase()} limit.` : '';
    const cert = rec.type === 'sick' && !rec.certificate ? '\nRemember to hand in the medical certificate.' : '';
    return `Saved as a draft: ${Core.describe(rec)}.\n${balanceLine}${over}${cert}\nReply SUBMIT to submit it, or UNDO to remove it.`;
  }

  return { handle, HELP };
}

module.exports = { createBot, HELP };
