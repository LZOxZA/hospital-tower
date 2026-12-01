/* Leave rules shared by the browser page and the server.
   Sick leave 15 days a year, casual leave 4 days a year, permissions 4 a month,
   annual leave set by the person. Dates are local calendar dates, 'YYYY-MM-DD'. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LeaveCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TYPES = { sick: 'Sick leave', annual: 'Annual leave', casual: 'Casual leave', permission: 'Permission' };
  const STATUSES = ['draft', 'submitted', 'approved'];
  const LIMITS = { sick: 15, casual: 4, permissionsPerMonth: 4, defaultAnnual: 30, maxAnnual: 120 };

  /* ---------- dates ---------- */
  const pad = n => String(n).padStart(2, '0');
  const toISO = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  function fromISO(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.getMonth() === +m[2] - 1 ? d : null; // rejects 2026-02-31
  }
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  function daysIncl(a, b) {
    const A = fromISO(a), B = fromISO(b);
    if (!A || !B) return 0;
    return Math.round((B - A) / 864e5) + 1;
  }
  const fmtDate = s => { const d = fromISO(s); return d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'; };
  const fmtShort = s => { const d = fromISO(s); return d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '—'; };
  const monthName = d => d.toLocaleDateString('en-GB', { month: 'long' });
  function fmtTime(t) {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    const ap = h >= 12 ? 'pm' : 'am';
    return `${h % 12 || 12}${m ? ':' + pad(m) : ''}${ap}`;
  }
  const fmtNum = n => (Math.round(n * 10) / 10).toString();

  /* ---------- balances ---------- */
  function balances(records, profile, now) {
    now = now || new Date();
    const y = String(now.getFullYear()), ym = toISO(now).slice(0, 7);
    const R = records || [];
    const sum = t => R.filter(r => r.type === t && (r.start || '').slice(0, 4) === y).reduce((a, r) => a + (Number(r.days) || 0), 0);
    return {
      sick: { used: sum('sick'), total: LIMITS.sick, period: y },
      annual: annualBalance(R, profile, now),
      casual: { used: sum('casual'), total: LIMITS.casual, period: y },
      permission: { used: R.filter(r => r.type === 'permission' && (r.start || '').slice(0, 7) === ym).length, total: LIMITS.permissionsPerMonth, period: monthName(now) },
    };
  }

  /* Annual leave.
     profile.annualEntitlement: days added on 1 January each year.
     profile.annualBalance = { date, left }: on that date, "left" days remained (leave before that date is already counted in it).
     With annualBalance set, unused days carry over: each new year adds annualEntitlement to what is left.
     Without it, every year simply starts at annualEntitlement. */
  function annualBalance(records, profile, now) {
    const y = now.getFullYear(), Y = String(y);
    const perYear = Math.max(0, Number(profile && profile.annualEntitlement != null ? profile.annualEntitlement : LIMITS.defaultAnnual) || 0);
    const annual = (records || []).filter(r => r.type === 'annual');
    const days = list => list.reduce((a, r) => a + (Number(r.days) || 0), 0);
    const a = profile && profile.annualBalance;
    if (!a || !fromISO(a.date) || !(Number(a.left) >= 0) || Number(a.date.slice(0, 4)) > y) {
      return { used: days(annual.filter(r => (r.start || '').slice(0, 4) === Y)), total: perYear, period: Y, perYear, carryOver: false };
    }
    const fromYear = Number(a.date.slice(0, 4));
    const counted = annual.filter(r => (r.start || '') >= a.date);
    const usedEarlier = days(counted.filter(r => Number(r.start.slice(0, 4)) < y));
    const total = Number(a.left) + perYear * (y - fromYear) - usedEarlier;
    const used = days(counted.filter(r => r.start.slice(0, 4) === Y));
    const carried = y > fromYear ? total - perYear : null;
    const note = y === fromYear ? `since ${fmtShort(a.date)}` : `includes ${fmtNum(Math.max(0, carried))} carried over`;
    return { used, total, period: Y, perYear, carryOver: true, carried, note };
  }

  function validateAnnualBalance(input) {
    const left = Number(input && input.left);
    if (!(left >= 0 && left <= 500) || Math.round(left * 2) !== left * 2) return { ok: false, error: 'Days left must be between 0 and 500, in whole or half days.' };
    if (!fromISO(input.date)) return { ok: false, error: 'The date is not a real date.' };
    return { ok: true, value: { date: input.date, left } };
  }

  /* ---------- manager reminders ----------
     Each item: { sev: 'act'|'stop'|'note'|'good', label, text, action?, id? }
     action is one of 'submitAll', 'writePermission', 'certificate', 'goAdmin'. */
  function reminders(records, profile, now) {
    now = now || new Date();
    const R = records || [];
    const out = []; const tISO = toISO(now); const b = balances(R, profile, now);
    const drafts = R.filter(r => r.status === 'draft');
    if (drafts.length) out.push({ sev: 'act', label: 'Submit', text: `${drafts.length} ${drafts.length === 1 ? 'paper is' : 'papers are'} written but not submitted yet.`, action: 'submitAll' });
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const daysLeft = lastDay - now.getDate();
    const permLeft = b.permission.total - b.permission.used;
    const wroteToday = R.some(r => r.type === 'permission' && r.start === tISO);
    if (permLeft > 0) {
      out.push(wroteToday
        ? { sev: 'good', label: 'Done', text: `Today’s permission is written. ${permLeft} of 4 left for ${monthName(now)}.` }
        : { sev: 'note', label: 'Today', text: `Did you take a permission today? Write it now so it is on record. ${permLeft} of 4 left for ${monthName(now)}${daysLeft <= 7 ? `, and the month ends in ${daysLeft + 1} ${daysLeft === 0 ? 'day' : 'days'}` : ''}.`, action: 'writePermission' });
    } else {
      const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      out.push({ sev: 'stop', label: 'Used up', text: `All 4 permissions for ${monthName(now)} are used. They reset on 1 ${monthName(next)}.` });
    }
    R.filter(r => r.type === 'sick' && !r.certificate && (r.start || '') <= tISO).slice(0, 3)
      .forEach(r => out.push({ sev: 'act', label: 'Certificate', text: `Hand in the medical certificate for your sick leave on ${fmtShort(r.start)}.`, action: 'certificate', id: r.id }));
    const sickLeft = b.sick.total - b.sick.used, casLeft = b.casual.total - b.casual.used, annLeft = b.annual.total - b.annual.used;
    if (sickLeft <= 3) out.push({ sev: sickLeft <= 0 ? 'stop' : 'note', label: 'Sick leave', text: sickLeft <= 0 ? `Your 15 sick leave days for ${now.getFullYear()} are used.` : `Only ${fmtNum(sickLeft)} sick leave ${sickLeft === 1 ? 'day is' : 'days are'} left this year.` });
    if (casLeft <= 1) out.push({ sev: casLeft <= 0 ? 'stop' : 'note', label: 'Casual leave', text: casLeft <= 0 ? `Your 4 casual leave days for ${now.getFullYear()} are used.` : `Only ${fmtNum(casLeft)} casual leave day is left this year.` });
    if (now.getMonth() >= 10 && annLeft > 0) out.push({ sev: 'note', label: 'Annual leave', text: b.annual.carryOver
      ? `You have ${fmtNum(annLeft)} annual leave days left. They carry over: on 1 January you will have ${fmtNum(annLeft + b.annual.perYear)}.`
      : `You still have ${fmtNum(annLeft)} annual leave days for ${now.getFullYear()}. Plan them before the year ends.` });
    if (!R.length) out.push({ sev: 'note', label: 'Start', text: 'No papers on record yet. Write your first leave or permission at the Administration desk.', action: 'goAdmin' });
    return out;
  }

  function sortRecs(a, b) { return (b.start || '').localeCompare(a.start || '') || String(b.createdAt || '').localeCompare(String(a.createdAt || '')); }

  /* ---------- the WhatsApp update ---------- */
  function updateText(records, profile, now) {
    now = now || new Date();
    const R = records || [];
    const b = balances(R, profile, now); const L = [];
    L.push(`*Leave update · ${now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}*`);
    const line = (name, x) => `${name}: ${fmtNum(x.used)} of ${fmtNum(x.total)} used, ${fmtNum(Math.max(0, x.total - x.used))} left${x.note ? ` (${x.note})` : ''}`;
    L.push(line('Sick leave', b.sick), line('Annual leave', b.annual), line('Casual leave', b.casual), line(`Permissions (${monthName(now)})`, b.permission));
    const drafts = R.filter(r => r.status === 'draft').sort(sortRecs);
    if (drafts.length) L.push('', `Not submitted yet: ${drafts.map(r => `${TYPES[r.type]} ${fmtShort(r.start)}`).join(', ')}`);
    const rem = reminders(R, profile, now).filter(r => r.sev === 'act' || r.sev === 'stop' || r.label === 'Today');
    if (rem.length) { L.push('', 'Reminders:'); rem.forEach(r => L.push('- ' + r.text)); }
    return L.join('\n');
  }

  function describe(rec) {
    if (rec.type === 'permission') return `${TYPES.permission} on ${fmtDate(rec.start)}${rec.timeFrom ? `, ${fmtTime(rec.timeFrom)}${rec.timeTo ? '–' + fmtTime(rec.timeTo) : ''}` : ''}`;
    const span = rec.end && rec.end !== rec.start ? `${fmtShort(rec.start)} → ${fmtDate(rec.end)}` : fmtDate(rec.start);
    return `${TYPES[rec.type]} ${span} (${fmtNum(Number(rec.days) || 0)} ${Number(rec.days) === 1 ? 'day' : 'days'})`;
  }

  /* ---------- reading a message without Claude ---------- */
  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
    'يناير': 0, 'فبراير': 1, 'مارس': 2, 'ابريل': 3, 'أبريل': 3, 'مايو': 4, 'يونيو': 5, 'يوليو': 6, 'اغسطس': 7, 'أغسطس': 7, 'سبتمبر': 8, 'اكتوبر': 9, 'أكتوبر': 9, 'نوفمبر': 10, 'ديسمبر': 11 };
  const MON_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|يناير|فبراير|مارس|ابريل|أبريل|مايو|يونيو|يوليو|اغسطس|أغسطس|سبتمبر|اكتوبر|أكتوبر|نوفمبر|ديسمبر)';
  const monIdx = s => { s = s.toLowerCase(); return s in MONTHS ? MONTHS[s] : MONTHS[s.slice(0, 3)]; };
  const toAsciiDigits = s => s.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660));

  function parseMessage(text, now) {
    now = now || new Date();
    let t = toAsciiDigits(String(text || '')).toLowerCase();
    const out = { type: 'unknown', start: '', end: '', days: 0, timeFrom: '', timeTo: '', note: '', certificate: false };
    if (/(sick|medical|ill\b|مرض|مرضية)/.test(t)) out.type = 'sick';
    else if (/(casual|urgent leave|عارض|عارضة|طارئ|طارئة)/.test(t)) out.type = 'casual';
    else if (/(permission|\bperm\b|excuse|leave early|استئذان|إذن|اذن)/.test(t)) out.type = 'permission';
    else if (/(annual|vacation|holiday|سنوي|سنوية)/.test(t)) out.type = 'annual';
    out.certificate = /(certificate|medical report|تقرير|شهادة)/.test(t);
    const y = now.getFullYear(); const dates = [];
    const mk = (d, m, yy) => { const dt = new Date(yy || y, m, d); return isNaN(dt) ? null : dt; };
    let m;
    const rangeRe = new RegExp('(\\d{1,2})\\s*(?:st|nd|rd|th)?\\s*(?:-|–|to|till|until|الى|إلى|حتى)\\s*(\\d{1,2})\\s*(?:st|nd|rd|th)?\\s+' + MON_RE + '(?:\\s+(\\d{4}))?', 'i');
    if ((m = rangeRe.exec(t))) { const mo = monIdx(m[3]); dates.push(mk(+m[1], mo, +m[4]), mk(+m[2], mo, +m[4])); t = t.replace(m[0], ' '); }
    const iso = /(\d{4})-(\d{1,2})-(\d{1,2})/g; while ((m = iso.exec(t))) dates.push(mk(+m[3], +m[2] - 1, +m[1]));
    const dm = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g; while ((m = dm.exec(t))) dates.push(mk(+m[1], +m[2] - 1, m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : 0));
    const dMon = new RegExp('(\\d{1,2})\\s*(?:st|nd|rd|th)?\\s+(?:of\\s+)?' + MON_RE, 'gi'); while ((m = dMon.exec(t))) dates.push(mk(+m[1], monIdx(m[2])));
    const monD = new RegExp(MON_RE + '\\s+(\\d{1,2})(?!\\d|:)', 'gi'); while ((m = monD.exec(t))) dates.push(mk(+m[2], monIdx(m[1])));
    if (/(today|اليوم)/.test(t)) dates.push(new Date(now));
    if (/(tomorrow|بكرة|بكره|باچر|باكر|غدا|غداً|بكرا)/.test(t)) dates.push(addDays(now, 1));
    if (/(yesterday|أمس|امس|البارحة)/.test(t)) dates.push(addDays(now, -1));
    const ds = dates.filter(Boolean).sort((a, b) => a - b);
    if (ds.length) { out.start = toISO(ds[0]); out.end = toISO(ds[ds.length - 1]); }
    const nd = /(\d+(?:\.5)?)\s*(?:days?|يوم|أيام|ايام)/.exec(t);
    if (nd) { out.days = +nd[1]; if (out.start && out.start === out.end && out.days > 1) out.end = toISO(addDays(fromISO(out.start), Math.ceil(out.days) - 1)); }
    else if (/(half day|نص يوم|نصف يوم)/.test(t)) out.days = 0.5;
    if (!out.start) out.start = out.end = toISO(now);
    if (!out.days) out.days = daysIncl(out.start, out.end);
    if (out.type === 'permission') {
      const tm = /(\d{1,2})(?::(\d{2}))?\s*(am|pm|ص|م)?\s*(?:-|–|to|till|until|الى|إلى|حتى)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|ص|م)?/.exec(t);
      if (tm) {
        const conv = (h, mi, ap, other) => { h = +h; ap = ap || other; if (ap === 'pm' || ap === 'م') { if (h < 12) h += 12; } else if (!ap && h < 7) h += 12; if ((ap === 'am' || ap === 'ص') && h === 12) h = 0; return `${pad(h)}:${pad(+(mi || 0))}`; };
        out.timeFrom = conv(tm[1], tm[2], tm[3], tm[6]); out.timeTo = conv(tm[4], tm[5], tm[6], null);
      }
      out.days = 0; out.end = out.start;
    }
    const raw = String(text || '').trim().replace(/\s+/g, ' ');
    out.note = raw.length > 120 ? raw.slice(0, 117) + '…' : raw;
    return out;
  }

  /* Clean up a parsed message (from Claude or parseMessage) into safe fields. */
  function normalizeParsed(p, now) {
    now = now || new Date();
    if (!p || typeof p !== 'object') return null;
    const time = v => /^\d{2}:\d{2}$/.test(v || '') ? v : '';
    const o = { type: TYPES[p.type] ? p.type : 'unknown', start: fromISO(p.start) ? p.start : '', end: fromISO(p.end) ? p.end : '',
      days: Math.max(0, Math.min(366, Number(p.days) || 0)), timeFrom: time(p.timeFrom), timeTo: time(p.timeTo),
      note: String(p.note || '').slice(0, 160), certificate: !!p.certificate };
    if (!o.start) o.start = toISO(now);
    if (!o.end || o.end < o.start) o.end = o.start;
    if (o.type === 'permission') { o.days = 0; o.end = o.start; } else if (!o.days) o.days = daysIncl(o.start, o.end);
    return o;
  }

  /* Validate a record coming from a person or a client. Returns { ok, value } or { ok:false, error }. */
  function validateRecord(input, now) {
    now = now || new Date();
    if (!input || typeof input !== 'object') return { ok: false, error: 'Send the paper as an object.' };
    if (!TYPES[input.type]) return { ok: false, error: 'Choose sick, annual, casual or permission.' };
    if (!fromISO(input.start)) return { ok: false, error: 'The start date is missing or not a real date.' };
    const status = input.status === 'submitted' ? 'submitted' : 'draft';
    const rec = { type: input.type, start: input.start, status, note: String(input.note || '').trim().slice(0, 160), certificate: false, timeFrom: '', timeTo: '' };
    if (input.type === 'permission') {
      rec.end = rec.start; rec.days = 0;
      for (const k of ['timeFrom', 'timeTo']) { if (input[k] && !/^\d{2}:\d{2}$/.test(input[k])) return { ok: false, error: 'Times must look like 09:30.' }; rec[k] = input[k] || ''; }
    } else {
      rec.end = input.end || input.start;
      if (!fromISO(rec.end)) return { ok: false, error: 'The end date is not a real date.' };
      if (rec.end < rec.start) return { ok: false, error: 'The end date is before the start date.' };
      const span = daysIncl(rec.start, rec.end);
      const days = input.days == null || input.days === '' ? span : Number(input.days);
      if (!(days > 0) || days > 366 || Math.round(days * 2) !== days * 2) return { ok: false, error: 'Days must be a whole or half number above zero.' };
      rec.days = days;
      if (input.type === 'sick') rec.certificate = !!input.certificate;
    }
    return { ok: true, value: rec };
  }

  return { TYPES, STATUSES, LIMITS, pad, toISO, fromISO, addDays, daysIncl, fmtDate, fmtShort, fmtTime, fmtNum, monthName,
    balances, annualBalance, validateAnnualBalance, reminders, updateText, describe, sortRecs, parseMessage, normalizeParsed, validateRecord };
});
