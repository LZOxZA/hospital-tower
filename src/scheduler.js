'use strict';
/* Daily WhatsApp reminder from the Manager's Office.
   Runs inside the web service: once a minute it checks whether today's reminder is due.
   The date of the last attempt is stored, so a restart never sends it twice. Run one instance. */
const Core = require('../public/leave-core.js');
const { getProfile } = require('./store');

function reminderText(records, profile, now) {
  const items = Core.reminders(records, profile, now).filter(r => r.sev === 'act' || r.sev === 'stop' || r.label === 'Today');
  const b = Core.balances(records, profile, now);
  const lines = ['*Manager’s Office · daily reminder*'];
  if (items.length) items.forEach(r => lines.push('- ' + r.text));
  else lines.push('- Nothing is waiting. Your papers are all submitted.');
  lines.push(`Balance: sick ${Core.fmtNum(b.sick.total - b.sick.used)}, annual ${Core.fmtNum(b.annual.total - b.annual.used)}, casual ${Core.fmtNum(b.casual.total - b.casual.used)} days; permissions ${b.permission.total - b.permission.used} this month.`);
  lines.push('Reply with your leave or permission, or SUBMIT to submit drafts.');
  return lines.join('\n');
}

function createScheduler({ store, whatsapp, cfg, now = () => new Date(), log = console }) {
  let timer = null, running = false;

  async function tick() {
    if (running || !whatsapp.configured || !cfg.reminder.enabled) return { sent: false, reason: 'off' };
    running = true;
    try {
      const at = now();
      const today = Core.toISO(at);
      const hhmm = `${Core.pad(at.getHours())}:${Core.pad(at.getMinutes())}`;
      if (!cfg.reminder.days.includes(at.getDay())) return { sent: false, reason: 'not a reminder day' };
      if (hhmm < cfg.reminder.time) return { sent: false, reason: 'too early' };
      if ((await store.getSetting('lastReminderDate', '')) === today) return { sent: false, reason: 'already sent' };
      await store.setSetting('lastReminderDate', today); // mark first: a failed send is logged, never repeated in a loop
      const [records, profile] = await Promise.all([store.listLeaves(), getProfile(store)]);
      await whatsapp.sendReminder(whatsapp.owner, reminderText(records, profile, at));
      log.info(`[reminder] sent for ${today}`);
      return { sent: true };
    } catch (e) {
      log.error('[reminder] could not send:', e.message);
      return { sent: false, reason: 'error', error: e.message };
    } finally { running = false; }
  }

  return {
    tick,
    start() { if (!timer) { timer = setInterval(tick, 60 * 1000); timer.unref && timer.unref(); setTimeout(tick, 5000).unref(); } },
    stop() { clearInterval(timer); timer = null; },
  };
}

module.exports = { createScheduler, reminderText };
