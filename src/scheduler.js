'use strict';
/* Sends reminders to WhatsApp and/or Telegram, checking once a minute:
   - personal reminders ("remind me to call the bank at 10"), each at its own time, repeating ones moved to their next time;
   - the Manager's Office daily reminder at REMINDER_TIME (leave, permissions, certificates, and today's reminders).
   Runs inside the web service. Run one instance of the app. */
const Core = require('../public/leave-core.js');
const R = require('./reminders');
const { getProfile } = require('./store');

function reminderText(records, profile, now, todays = []) {
  const items = Core.reminders(records, profile, now).filter(r => r.sev === 'act' || r.sev === 'stop' || r.label === 'Today');
  const b = Core.balances(records, profile, now);
  const lines = ['*Manager’s Office · daily reminder*'];
  if (items.length) items.forEach(r => lines.push('- ' + r.text));
  else lines.push('- Nothing is waiting. Your papers are all submitted.');
  if (todays.length) { lines.push('', '*Still to come today*'); todays.forEach(r => lines.push(`- ${Core.pad(new Date(r.dueAt).getHours())}:${Core.pad(new Date(r.dueAt).getMinutes())} ${r.text}`)); }
  lines.push('', `Balance: sick ${Core.fmtNum(b.sick.total - b.sick.used)}, annual ${Core.fmtNum(b.annual.total - b.annual.used)}, casual ${Core.fmtNum(b.casual.total - b.casual.used)} days; permissions ${b.permission.total - b.permission.used} this month.`);
  lines.push('Reply with your leave, a reminder, or SUBMIT to submit drafts.');
  return lines.join('\n');
}

function personalText(r, next) {
  return `⏰ *Reminder:* ${r.text}` + (next ? `\n(Next time: ${R.label(next)}, ${R.REPEAT_LABEL[r.repeat]}.)` : '');
}

function createScheduler({ store, whatsapp, telegram, cfg, now = () => new Date(), log = console }) {
  let timer = null, running = false;
  const retryAt = new Map(); // reminder id -> time before which a failed send is not retried
  const channels = [];
  if (whatsapp && whatsapp.configured) channels.push({ name: 'WhatsApp', send: text => whatsapp.sendReminder(whatsapp.owner, text) });
  if (telegram && telegram.configured && telegram.ownerSet) channels.push({ name: 'Telegram', send: text => telegram.sendText(telegram.ownerId, text) });

  async function notify(text) {
    const sentTo = [];
    for (const c of channels) {
      try { await c.send(text); sentTo.push(c.name); }
      catch (e) { log.error(`[reminder] could not send to ${c.name}:`, e.message); }
    }
    return sentTo;
  }

  async function personal(at) {
    const sent = [];
    for (const r of await store.dueReminders(at)) {
      if ((retryAt.get(r.id) || 0) > at.getTime()) continue;
      const next = R.nextDue(r.dueAt, r.repeat, at, cfg.reminder && cfg.reminder.days);
      const to = await notify(personalText(r, next));
      if (!to.length) { retryAt.set(r.id, at.getTime() + 10 * 60 * 1000); continue; } // try again in 10 minutes
      retryAt.delete(r.id);
      await store.markReminderSent(r.id, r.dueAt, next);
      sent.push(r.text);
    }
    if (sent.length) log.info(`[reminder] sent ${sent.length} personal reminder(s)`);
    return sent;
  }

  async function daily(at) {
    if (!cfg.reminder.enabled) return { sent: false, reason: 'off' };
    const today = Core.toISO(at);
    const hhmm = `${Core.pad(at.getHours())}:${Core.pad(at.getMinutes())}`;
    if (!cfg.reminder.days.includes(at.getDay())) return { sent: false, reason: 'not a reminder day' };
    if (hhmm < cfg.reminder.time) return { sent: false, reason: 'too early' };
    if ((await store.getSetting('lastReminderDate', '')) === today) return { sent: false, reason: 'already sent' };
    await store.setSetting('lastReminderDate', today); // mark first: a failed send is logged, never repeated in a loop
    const [records, profile, pending] = await Promise.all([store.listLeaves(), getProfile(store), store.listReminders()]);
    const todays = pending.filter(r => Core.toISO(new Date(r.dueAt)) === today && new Date(r.dueAt) > at);
    const sentTo = await notify(reminderText(records, profile, at, todays));
    if (sentTo.length) log.info(`[reminder] daily reminder for ${today} sent to ${sentTo.join(' and ')}`);
    return { sent: sentTo.length > 0, to: sentTo };
  }

  async function tick() {
    if (running || !channels.length) return { sent: false, reason: 'off' };
    running = true;
    try {
      const at = now();
      const personalSent = await personal(at);
      const result = await daily(at);
      return Object.assign({ personal: personalSent }, result);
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

module.exports = { createScheduler, reminderText, personalText };
