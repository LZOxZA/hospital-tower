'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../public/leave-core.js');

const NOW = new Date(2026, 11, 1, 10, 0); // Tue 1 Dec 2026

test('reads an English permission with times', () => {
  const p = Core.normalizeParsed(Core.parseMessage('Permission tomorrow 9 to 11am for dentist', NOW), NOW);
  assert.equal(p.type, 'permission');
  assert.equal(p.start, '2026-12-02');
  assert.equal(p.timeFrom, '09:00');
  assert.equal(p.timeTo, '11:00');
  assert.equal(p.days, 0);
});

test('reads an Arabic sick leave range', () => {
  const p = Core.normalizeParsed(Core.parseMessage('اجازة مرضية من 3 الى 4 ديسمبر', NOW), NOW);
  assert.equal(p.type, 'sick');
  assert.equal(p.start, '2026-12-03');
  assert.equal(p.end, '2026-12-04');
  assert.equal(p.days, 2);
});

test('reads "2 days" from today as a two-day span', () => {
  const p = Core.normalizeParsed(Core.parseMessage('casual leave 2 days from today', NOW), NOW);
  assert.equal(p.type, 'casual');
  assert.equal(p.start, '2026-12-01');
  assert.equal(p.end, '2026-12-02');
  assert.equal(p.days, 2);
});

test('an unrelated message stays unknown', () => {
  assert.equal(Core.parseMessage('good morning', NOW).type, 'unknown');
});

test('validateRecord rejects bad input and accepts half days', () => {
  assert.equal(Core.validateRecord({ type: 'holiday', start: '2026-12-01' }).ok, false);
  assert.equal(Core.validateRecord({ type: 'sick', start: '2026-02-31' }).ok, false);
  assert.equal(Core.validateRecord({ type: 'sick', start: '2026-12-05', end: '2026-12-04' }).ok, false);
  assert.equal(Core.validateRecord({ type: 'annual', start: '2026-12-05', days: 0.3 }).ok, false);
  const ok = Core.validateRecord({ type: 'annual', start: '2026-12-05', days: 0.5, status: 'submitted' });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.days, 0.5);
  assert.equal(ok.value.status, 'submitted');
  assert.equal(Core.validateRecord({ type: 'permission', start: '2026-12-05', timeFrom: '9am' }).ok, false);
});

test('balances count the current year and month only', () => {
  const recs = [
    { type: 'sick', start: '2026-03-01', days: 2 },
    { type: 'sick', start: '2025-12-30', days: 5 },
    { type: 'casual', start: '2026-12-01', days: 1 },
    { type: 'permission', start: '2026-12-01' },
    { type: 'permission', start: '2026-11-20' },
    { type: 'annual', start: '2026-07-01', days: 10 },
  ];
  const b = Core.balances(recs, { annualEntitlement: 21 }, NOW);
  assert.deepEqual([b.sick.used, b.sick.total], [2, 15]);
  assert.deepEqual([b.casual.used, b.casual.total], [1, 4]);
  assert.deepEqual([b.permission.used, b.permission.total], [1, 4]);
  assert.deepEqual([b.annual.used, b.annual.total], [10, 21]);
});

test('manager reminds about drafts, today\'s permission and missing certificates', () => {
  const recs = [{ id: 'a', type: 'sick', start: '2026-11-29', end: '2026-11-30', days: 2, status: 'draft', certificate: false }];
  const r = Core.reminders(recs, {}, NOW);
  assert.ok(r.find(x => x.action === 'submitAll'));
  assert.ok(r.find(x => x.action === 'writePermission'));
  assert.ok(r.find(x => x.action === 'certificate' && x.id === 'a'));
  const text = Core.updateText(recs, {}, NOW);
  assert.match(text, /Sick leave: 2 of 15 used, 13 left/);
  assert.match(text, /Not submitted yet: Sick leave 29 Nov/);
});

test('all four permissions used is a stop reminder', () => {
  const recs = [1, 2, 3, 4].map(d => ({ type: 'permission', start: `2026-12-0${d}`, status: 'submitted' }));
  const r = Core.reminders(recs, {}, NOW);
  assert.ok(r.find(x => x.sev === 'stop' && /All 4 permissions/.test(x.text)));
});
