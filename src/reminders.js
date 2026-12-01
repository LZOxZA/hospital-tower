'use strict';
/* Personal reminders: "remind me to call the bank tomorrow at 10".
   Times are local to the server's time zone (TZ), written 'YYYY-MM-DD HH:MM'. */
const Core = require('../public/leave-core.js');

const REPEATS = ['none', 'daily', 'workdays', 'weekly', 'monthly', 'yearly'];
const REPEAT_LABEL = { none: '', daily: 'every day', workdays: 'every work day', weekly: 'every week', monthly: 'every month', yearly: 'every year' };

const localString = d => `${Core.toISO(d)} ${Core.pad(d.getHours())}:${Core.pad(d.getMinutes())}`;

/* 'YYYY-MM-DD HH:MM' (or with T) in the server's time zone -> Date, or null. */
function parseLocal(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  if (d.getMonth() !== +m[2] - 1 || d.getDate() !== +m[3] || +m[4] > 23 || +m[5] > 59) return null;
  return d;
}

function label(dueAt) {
  const d = new Date(dueAt);
  return `${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}, ${Core.pad(d.getHours())}:${Core.pad(d.getMinutes())}`;
}

function describe(r) {
  return `${label(r.dueAt)} · ${r.text}${r.repeat && r.repeat !== 'none' ? ` (${REPEAT_LABEL[r.repeat]})` : ''}`;
}

/* The next time a repeating reminder is due, after `after`. workDays: weekday numbers, 0 = Sunday. */
function nextDue(dueAt, repeat, after, workDays) {
  if (!repeat || repeat === 'none') return null;
  const base = new Date(dueAt);
  const day = base.getDate();
  let d = new Date(base);
  for (let i = 1; i < 5000; i++) {
    if (repeat === 'daily') d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i, base.getHours(), base.getMinutes());
    else if (repeat === 'workdays') {
      d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i, base.getHours(), base.getMinutes());
      if (workDays && workDays.length && !workDays.includes(d.getDay())) continue;
    } else if (repeat === 'weekly') d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 7 * i, base.getHours(), base.getMinutes());
    else if (repeat === 'monthly') {
      const first = new Date(base.getFullYear(), base.getMonth() + i, 1, base.getHours(), base.getMinutes());
      const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
      d = new Date(first.getFullYear(), first.getMonth(), Math.min(day, last), base.getHours(), base.getMinutes());
    } else if (repeat === 'yearly') {
      const last = new Date(base.getFullYear() + i, base.getMonth() + 1, 0).getDate();
      d = new Date(base.getFullYear() + i, base.getMonth(), Math.min(day, last), base.getHours(), base.getMinutes());
    } else return null;
    if (d > after) return d;
  }
  return null;
}

/* Checks a reminder from a person, Claude or the page. due: 'YYYY-MM-DD HH:MM' local. */
function validateReminder(input, now) {
  const text = String((input && input.text) || '').trim().replace(/\s+/g, ' ');
  if (!text) return { ok: false, error: 'Say what the reminder is about.' };
  if (text.length > 300) return { ok: false, error: 'Keep the reminder under 300 characters.' };
  const due = parseLocal(input.due);
  if (!due) return { ok: false, error: 'The time must look like 2026-12-02 10:00.' };
  if (due < new Date(now.getTime() - 60 * 1000)) return { ok: false, error: `That time (${localString(due)}) has already passed.` };
  const repeat = REPEATS.includes(input.repeat) ? input.repeat : 'none';
  return { ok: true, value: { text, dueAt: due, repeat } };
}

/* ---------- reading "remind me ..." without Claude ---------- */
// The optional joining word must stand alone: "remind me tomorrow" keeps "tomorrow", "ذكرني بعد" keeps "بعد".
const TRIGGER = /^(?:please\s+)?(?:remind me(?:\s+(?:to|about|that)(?=\s))?|reminder(?:\s+(?:to|for)(?=\s))?|ذكّ?رني(?:\s+(?:ب|ان|أن)(?=\s))?|تذكير(?:\s+ب(?=\s))?)\s*[:,-]?\s*/i;

function parseReminderMessage(text, now) {
  let t = String(text || '').trim();
  if (!TRIGGER.test(t)) return null;
  t = t.replace(TRIGGER, '');
  let lower = t.toLowerCase().replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660));
  let repeat = 'none';
  const reps = [[/\b(every day|daily)\b|كل يوم|يوميا/, 'daily'], [/\b(every work ?day|weekdays|every weekday)\b|كل يوم عمل/, 'workdays'],
    [/\b(every week|weekly)\b|كل اسبوع|كل أسبوع|اسبوعيا/, 'weekly'], [/\b(every month|monthly)\b|كل شهر|شهريا/, 'monthly'], [/\b(every year|yearly|annually)\b|كل سنة|سنويا/, 'yearly']];
  for (const [re, r] of reps) if (re.test(lower)) { repeat = r; lower = lower.replace(re, ' '); break; }
  // relative: "in 5 minutes", "in 2 hours", "in an hour", "in half an hour", "بعد 5 دقائق", "بعد ساعتين"
  const rel = /\bin\s+(\d+|an?|half an?)\s*(minutes?|mins?|hours?|hrs?|h)\b|بعد\s*(\d+)?\s*(دقيقة|دقائق|دقايق|ساعة|ساعات|ساعتين|نص ساعة|نصف ساعة)/i.exec(lower);
  if (rel) {
    let mins;
    if (rel[2]) { const n = /^half/.test(rel[1]) ? 0.5 : /^an?$/.test(rel[1]) ? 1 : Number(rel[1]); mins = /^(h|hr|hrs|hour|hours)$/.test(rel[2]) ? n * 60 : n; }
    else { const unit = rel[4]; const n = rel[3] ? Number(rel[3]) : 1; mins = /نص|نصف/.test(unit) ? 30 : unit === 'ساعتين' ? 120 : /ساع/.test(unit) ? n * 60 : n; }
    if (mins > 0 && mins <= 60 * 24 * 365) {
      const at = new Date(now.getTime() + mins * 60000);
      const plain = t.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660));
      const escaped = rel[0].replace(/[.*+?^${}()|[\]\\]/g, ch => '\\' + ch);
      const what = cleanWhat(plain.replace(new RegExp(escaped, 'i'), ' '));
      return { text: what, due: localString(at), repeat };
    }
  }
  // time: "at 10", "10am", "10:30", "15:00", "الساعة 10"
  let hh = null, mm = 0;
  const tm = /(?:\bat\s+|الساعة\s*)?\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|ص|م)?\b/i;
  const timeMatch = /(?:\bat\s+\d{1,2}|\b\d{1,2}:\d{2}|\b\d{1,2}\s*(?:am|pm)\b|الساعة\s*\d{1,2})/i.exec(lower);
  if (timeMatch) {
    const m = tm.exec(lower.slice(timeMatch.index));
    if (m) {
      hh = +m[1]; mm = +(m[2] || 0); const ap = (m[3] || '').toLowerCase();
      if ((ap === 'pm' || ap === 'م') && hh < 12) hh += 12;
      if ((ap === 'am' || ap === 'ص') && hh === 12) hh = 0;
      if (!ap && !m[2] && hh >= 1 && hh <= 6) hh += 12; // "at 4" means 4 in the afternoon
      if (hh > 23 || mm > 59) hh = null;
    }
  }
  // date: reuse the leave reader's dates (today, tomorrow, 3 Dec, 3/12, weekday names are not read)
  const p = Core.parseMessage(lower, now);
  const explicitDate = /(today|tomorrow|tonight|yesterday|اليوم|بكرة|بكره|غدا|غداً|بكرا|\d{1,2}\/\d{1,2}|\d{4}-\d{2}-\d{2}|\d{1,2}\s*(st|nd|rd|th)?\s+(of\s+)?[a-z؀-ۿ]{3,})/i.test(lower);
  let day = Core.fromISO(p.start) || now;
  if (/tonight/.test(lower) && hh === null) hh = 20;
  if (hh === null) hh = 9;
  let due = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hh, mm);
  if (due <= now && !explicitDate) due = new Date(due.getFullYear(), due.getMonth(), due.getDate() + 1, hh, mm);
  // what to be reminded of: the message without the time and date words
  return { text: cleanWhat(t), due: localString(due), repeat };
}

function cleanWhat(t) {
  let what = t
    .replace(/\b(today|tomorrow|tonight|every day|daily|every week|weekly|every month|monthly|every year|yearly|annually|every work ?day|weekdays)\b/gi, ' ')
    .replace(/اليوم|بكرة|بكره|غدا|غداً|بكرا|كل يوم|كل اسبوع|كل أسبوع|كل شهر|كل سنة/g, ' ')
    .replace(/\b(on\s+)?(the\s+)?\d{1,2}\s*(st|nd|rd|th)?\s+(of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/gi, ' ')
    .replace(/\b(at|on)\s+\d{1,2}(:\d{2})?\s*(am|pm)?\b/gi, ' ').replace(/\b\d{1,2}:\d{2}\s*(am|pm)?\b|\b\d{1,2}\s*(am|pm)\b/gi, ' ')
    .replace(/الساعة\s*\d{1,2}(:\d{2})?\s*(ص|م)?/g, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b|\b\d{4}-\d{2}-\d{2}\b/g, ' ')
    .replace(/\s+(at|on|to)\s*$/i, ' ').replace(/\s+/g, ' ').trim().replace(/^(to|about|that)\s+/i, '');
  if (!what) what = 'Reminder';
  return what.charAt(0).toUpperCase() + what.slice(1);
}

module.exports = { REPEATS, REPEAT_LABEL, parseLocal, localString, label, describe, nextDue, validateReminder, parseReminderMessage };
