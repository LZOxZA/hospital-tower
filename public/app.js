/* Hospital Tower page: floors, lift, leave office, manager desk and lab reader, backed by the server API. */
(function(){
'use strict';
const Core = window.LeaveCore;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
function el(tag, attrs, ...kids){
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})){
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k === 'style') e.setAttribute('style', v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids){ if (k == null) continue; e.append(k.nodeType ? k : document.createTextNode(String(k))); }
  return e;
}
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const { TYPES, toISO, fromISO, daysIncl, fmtDate, fmtShort, fmtTime, fmtNum, monthName } = Core;
let toastTimer;
function toast(msg){ const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, 3600); }

/* ------------------------------------------------------------------ Floors */
const FLOORS = [
  { key:'G', label:'Ground floor', name:'Emergency & Reception', sign:'G · EMERGENCY & RECEPTION', color:'#C93636', ink:'#FFFFFF', people:18,
    rooms:['TRIAGE','ER BAY 1','ER BAY 2','RESUS'], visitor:'Visitor',
    workers:[['Receptionist','office'],['Receptionist','office'],['Triage nurse','scrubs'],['Triage nurse','scrubs'],['ER physician','coat'],['ER physician','coat'],['Paramedic','para'],['Security officer','security'],['Patient guide','guide',1],['Patient guide','guide',1]] },
  { key:'1', label:'1st floor', name:'Laboratory', sign:'1 · LABORATORY & MICROBIOLOGY', color:'#2C67CC', ink:'#FFFFFF', people:16,
    rooms:['MICROBIOLOGY','HAEMATOLOGY','CHEMISTRY','BLOOD BANK'], visitor:'Patient · samples or results',
    workers:[['Lab technician','labscrubs'],['Lab technician','labscrubs'],['Lab technician','labscrubs'],['Microbiologist','coat'],['Microbiologist','coat'],['Results officer','office'],['Results officer','office'],['Phlebotomist','labscrubs'],['Phlebotomist','labscrubs'],['Pathologist','coat']] },
  { key:'2', label:'2nd floor', name:'Staff Games Lounge', sign:'2 · STAFF GAMES LOUNGE', color:'#D9820E', ink:'#1E1300', people:19,
    rooms:['VR ROOM','CONSOLES','BOARD GAMES','REST PODS'], visitor:'Staff member · on break',
    workers:[['Nurse · console games','scrubs'],['Lab technician · console games','labscrubs'],['Receptionist · console games','office'],['Paramedic · table tennis','para'],['ER physician · table tennis','coat'],['Security officer · foosball','security'],['Phlebotomist · foosball','labscrubs'],['HR clerk · arcade','office'],['Microbiologist · board games','coat'],['Secretary · board games','office']] },
  { key:'3', label:'3rd floor', name:'Administration', sign:'3 · ADMINISTRATION · LEAVE OFFICE', color:'#1F8A59', ink:'#FFFFFF', people:15,
    rooms:['RECORDS','LEAVE ARCHIVE','HR','PRINT ROOM'], visitor:'Staff member · paperwork',
    workers:[['Leave officer','office'],['Leave officer','office'],['Permissions desk','office'],['Permissions desk','office'],['HR clerk','office'],['HR clerk','office'],['Records clerk','office'],['Records clerk','office'],['Payroll clerk','office'],['Admin supervisor','suit']] },
  { key:'4', label:'4th floor', name:'Manager’s Office', sign:'4 · MANAGEMENT', color:'#7450BE', ink:'#FFFFFF', people:17,
    rooms:['MANAGER','MEETING ROOM','SUBMISSIONS','MONTHLY STAT'], visitor:'Staff member · meeting',
    workers:[['Department manager','suit'],['Assistant manager','suit'],['Executive secretary','office'],['Executive secretary','office'],['Reminder coordinator','office'],['Reminder coordinator','office'],['Document controller','office'],['Document controller','office'],['Quality officer','office'],['Office assistant','office',1]] },
];
const FLOOR_DESC = ['Visitors, triage and emergency cases','Lab results and microbiology reading','Break-time games for workers','Sick, annual and casual leave, permissions','Reminders, your papers and monthly lab stats'];

function buildDirectory(){
  const dir = $('#dir');
  for (let i = 4; i >= 0; i--){
    const f = FLOORS[i];
    dir.append(el('button', { type:'button', 'data-go': String(i) },
      el('span', { class:'num', style:`background:var(--f${i});color:var(--f${i}-ink)`, text: f.key }),
      el('span', {}, el('strong', { text: f.name }), el('span', { class:'d', text: f.label + ' · ' + FLOOR_DESC[i] })),
      el('span', { class:'hc' }, `${f.people} people`, el('br'), '10 workers')));
  }
  FLOORS.forEach((f, i) => {
    const ul = $(`[data-roster="${i}"]`); if (!ul) return;
    const counts = new Map(); for (const [role] of f.workers) counts.set(role, (counts.get(role) || 0) + 1);
    for (const [role, n] of counts) ul.append(el('li', {}, el('b', { text: n }), role));
  });
}

/* ------------------------------------------------------------------ Floor selection */
let tower = null;
const PANE_HASH = ['ground','lab','lounge','admin','manager'];
function selectFloor(which, opts = {}){
  $$('.lift-btn').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.go === String(which))));
  $$('.pane').forEach(p => p.hidden = p.dataset.pane !== String(which));
  const ind = $('#stage-ind'), key = $('#ind-key'), txt = $('#ind-text');
  txt.replaceChildren();
  if (which === 'all'){
    key.textContent = 'H'; ind.style.removeProperty('--ic'); ind.style.removeProperty('--ic-ink');
    txt.append('Whole building', el('small', { text:'Pick a floor with the lift buttons' }));
  } else {
    const f = FLOORS[which];
    key.textContent = f.key; ind.style.setProperty('--ic', `var(--f${which})`); ind.style.setProperty('--ic-ink', `var(--f${which}-ink)`);
    txt.append(f.name, el('small', { text: `${f.label} · ${f.people} people · 10 workers` }));
  }
  if (tower) tower.focus(which === 'all' ? -1 : +which);
  if (!opts.fromHash){ const h = which === 'all' ? '' : PANE_HASH[which]; try { history.replaceState(null, '', h ? '#' + h : location.pathname); } catch(e){} }
  if (opts.scroll && window.innerWidth <= 980) $('#desk').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block:'start' });
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-go]'); if (!b) return;
  const v = b.dataset.go; selectFloor(v === 'all' ? 'all' : +v, { scroll: !b.classList.contains('lift-btn') });
});
function fromHash(){ const i = PANE_HASH.indexOf(location.hash.slice(1)); selectFloor(i >= 0 ? i : 'all', { fromHash:true }); }
window.addEventListener('hashchange', fromHash);

/* ------------------------------------------------------------------ Visitor help */
const HELP = {
  emergency: ['0', 'Go straight to the Emergency department on the Ground floor. A triage nurse will see you first. In a life-threatening emergency, call your local emergency number now.'],
  sample: ['1', 'Samples are taken at the sample reception counter on the 1st floor. Bring your request form and ID.'],
  results: ['1', 'The Laboratory on the 1st floor reads lab results, and microbiology cultures in detail. You can also paste your report into the lab result reader there.'],
  leave: ['3', 'The Administration department on the 3rd floor handles sick leave, annual leave, casual leave and permissions.'],
  manager: ['4', 'The Manager’s Office on the 4th floor reminds you about permissions and submits your papers.'],
  break: ['2', 'Staff on a break can go to the Games Lounge on the 2nd floor.'],
  coffee: [null, 'Every floor has a coffee machine in the front left corner, next to the window.'],
};
function renderHelp(){
  const [fl, text] = HELP[$('#help-q').value];
  const a = $('#help-a'); a.replaceChildren(el('p', { text }));
  if (fl !== null) a.append(el('div', { class:'actions' }, el('button', { class:'btn small', 'data-go': fl, type:'button', text: `Take the lift to ${FLOORS[fl].label}` })));
}

/* ------------------------------------------------------------------ Server API */
const S = { loaded:false, records:[], reminders:[], profile:{ annualEntitlement:30, phone:'' }, config:null, note:'Opening your file…', noteBad:false };
async function api(method, url, body){
  const res = await fetch(url, { method, headers: body ? { 'Content-Type':'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials:'same-origin' });
  let data = null; try { data = await res.json(); } catch(e){}
  if (res.status === 401 && data && data.login){ showLogin(); throw Object.assign(new Error('Sign in first.'), { quiet:true }); }
  if (!res.ok) throw new Error((data && data.error) || `The server answered ${res.status}.`);
  return data;
}
async function refresh(){
  try {
    const d = await api('GET', '/api/state');
    Object.assign(S, { loaded:true, records:d.records, reminders:d.reminders || [], profile:d.profile, config:d.config, noteBad:false,
      note: d.config.storage === 'postgres' ? 'Saved in your hospital database.' : 'Saved in a local file on the server (development mode).' });
    $('#btn-signout').hidden = !d.config.auth;
    const ver = $('#app-version'); if (ver && d.config.version) ver.textContent = ` · version ${d.config.version}`;
  } catch(e){ if (!e.quiet){ S.note = 'Your papers could not be loaded: ' + e.message; S.noteBad = true; } }
  renderAll();
}
async function act(promise, okMsg){
  try { await promise; if (okMsg) toast(okMsg); } catch(e){ if (!e.quiet) toast(e.message); }
  await refresh();
}
const createLeave = rec => api('POST', '/api/leaves', rec);
const patchLeave = (id, patch) => api('PATCH', `/api/leaves/${encodeURIComponent(id)}`, patch);
const deleteLeave = id => api('DELETE', `/api/leaves/${encodeURIComponent(id)}`);

/* ------------------------------------------------------------------ Login */
function showLogin(){ $('#login').hidden = false; setTimeout(() => $('#login-pw').focus(), 30); }
$('#login-form').addEventListener('submit', async e => {
  e.preventDefault(); const err = $('#login-err'); err.hidden = true;
  try { await api('POST', '/api/login', { password: $('#login-pw').value }); $('#login').hidden = true; $('#login-pw').value = ''; refresh(); }
  catch(x){ err.textContent = x.message; err.hidden = false; }
});
$('#btn-signout').addEventListener('click', async () => { try { await api('POST', '/api/logout'); } catch(e){} S.records = []; renderAll(); showLogin(); });

/* ------------------------------------------------------------------ Balances */
function renderBalances(container, compact){
  const b = Core.balances(S.records, S.profile, new Date()); const now = new Date();
  container.replaceChildren();
  for (const t of ['sick','annual','casual','permission']){
    const x = b[t]; const left = x.total - x.used; const pct = x.total ? Math.min(100, x.used / x.total * 100) : 100;
    const card = el('div', { class: 'bal' + (left <= 0 ? ' out' : left <= Math.max(1, x.total * 0.2) ? ' low' : '') });
    card.append(el('span', { class:'k', text: t === 'permission' ? `Permissions · ${monthName(now)}` : TYPES[t] }));
    card.append(el('span', { class:'v' }, fmtNum(Math.max(0, left)), el('small', { text: t === 'permission' ? ' left' : ' days left' })));
    const u = el('span', { class:'u' }, `${fmtNum(x.used)} of ${fmtNum(x.total)} used ${t === 'permission' ? 'this month' : 'in ' + x.period}`);
    if (left < 0) u.append(` · ${fmtNum(-left)} over`);
    card.append(el('div', { class:'meter' }, el('i', { style:`width:${pct}%` })), u);
    if (t === 'annual' && x.note) u.append(` · ${x.note}`);
    if (t === 'annual' && !compact){
      const per = el('input', { type:'number', id:'annual-per-year', min:'0', max:'120', step:'0.5', value: String(x.perYear), 'aria-label':'Annual leave days added each year' });
      per.addEventListener('change', () => act(api('PUT', '/api/profile', { annualEntitlement: Number(per.value) || 0 }), `Every 1 January now adds ${fmtNum(Number(per.value) || 0)} days.`));
      const leftNow = el('input', { type:'number', id:'annual-left-now', min:'0', max:'500', step:'0.5', placeholder: fmtNum(Math.max(0, left)), 'aria-label':'Annual leave days left today' });
      leftNow.addEventListener('change', () => { if (leftNow.value === '') return; act(api('PUT', '/api/profile', { annualBalance: { left: Number(leftNow.value) } }), `Saved: ${fmtNum(Number(leftNow.value))} days left today. Unused days carry over.`); });
      card.append(el('label', { class:'check', style:'font-size:13px;color:var(--muted)' }, 'Added each year', per),
        el('label', { class:'check', style:'font-size:13px;color:var(--muted)' }, 'Days left today', leftNow));
    }
    container.append(card);
  }
}

/* ------------------------------------------------------------------ Records */
const confirmDel = new Map();
function recordRow(r, ctx){
  const row = el('div', { class:'rec' }); const left = el('div', {});
  left.append(el('div', { class:'what' }, TYPES[r.type] || 'Paper', el('span', { class:'pill ' + r.status, text: r.status })));
  const when = r.type === 'permission'
    ? `${fmtDate(r.start)}${r.timeFrom ? ' · ' + fmtTime(r.timeFrom) + (r.timeTo ? '–' + fmtTime(r.timeTo) : '') : ''}`
    : `${fmtDate(r.start)}${r.end && r.end !== r.start ? ' → ' + fmtDate(r.end) : ''} · ${fmtNum(Number(r.days) || 0)} ${Number(r.days) === 1 ? 'day' : 'days'}`;
  left.append(el('div', { class:'when', text: when }));
  const extra = [];
  if (r.note) extra.push(r.note);
  if (r.type === 'sick') extra.push(r.certificate ? 'Certificate handed in' : 'Certificate not handed in yet');
  if (r.source === 'whatsapp') extra.push('From WhatsApp');
  if (extra.length) left.append(el('div', { class:'note', text: extra.join(' · ') }));
  const acts = el('div', { class:'ra' });
  if (r.status === 'draft') acts.append(el('button', { class:'btn small primary', type:'button', text:'Submit', onclick: () => act(patchLeave(r.id, { status:'submitted' }), `${TYPES[r.type]} submitted.`) }));
  if (r.status === 'submitted' && ctx !== 'drafts') acts.append(el('button', { class:'btn small', type:'button', text:'Mark approved', onclick: () => act(patchLeave(r.id, { status:'approved' }), 'Marked as approved.') }));
  if (r.type === 'sick' && !r.certificate && ctx !== 'drafts') acts.append(el('button', { class:'btn small', type:'button', text:'Certificate in', onclick: () => act(patchLeave(r.id, { certificate:true }), 'Certificate recorded.') }));
  if (ctx !== 'drafts'){
    const armed = confirmDel.get(r.id) > Date.now();
    acts.append(el('button', { class:'btn small' + (armed ? ' danger' : ''), type:'button', text: armed ? 'Confirm delete' : 'Delete', onclick: () => {
      if (confirmDel.get(r.id) > Date.now()){ confirmDel.delete(r.id); act(deleteLeave(r.id), 'Deleted.'); }
      else { confirmDel.set(r.id, Date.now() + 4000); renderAll(); setTimeout(renderAll, 4100); }
    } }));
  }
  row.append(left, acts); return row;
}
function renderRecords(){
  const box = $('#recs'); box.replaceChildren();
  const recs = S.records.slice().sort(Core.sortRecs);
  $('#rec-count').textContent = recs.length ? `${recs.length} on record` : '';
  if (!S.loaded){ box.append(el('div', { class:'empty-state', text:'Opening your file…' })); return; }
  if (!recs.length){ box.append(el('div', { class:'empty-state', text:'No papers yet. Write your first leave or permission above, or send it on WhatsApp.' })); return; }
  recs.forEach(r => box.append(recordRow(r)));
}

/* ------------------------------------------------------------------ Request form */
const form = $('#lv-form');
let daysTouched = false;
const lvType = () => (form.querySelector('input[name="lv-type"]:checked') || {}).value || 'sick';
function setType(t){ const r = form.querySelector(`input[name="lv-type"][value="${t}"]`); if (r) r.checked = true; syncForm(); }
function syncForm(){
  const t = lvType(); const perm = t === 'permission';
  $('#lv-end-wrap').hidden = perm; $('#lv-days-wrap').hidden = perm; $('#lv-time-row').hidden = !perm;
  $('#lv-start-label').textContent = perm ? 'Date' : 'From';
  $('#lv-cert-wrap').hidden = t !== 'sick';
  if (!perm){
    const s = $('#lv-start').value, e = $('#lv-end').value;
    if (s && (!e || e < s)) $('#lv-end').value = s;
    if (!daysTouched){ const n = daysIncl($('#lv-start').value, $('#lv-end').value); $('#lv-days').value = n > 0 ? n : ''; }
  }
  checkWarn();
}
function checkWarn(){
  const t = lvType(); const w = $('#lv-warn'); const b = Core.balances(S.records, S.profile, fromISO($('#lv-start').value) || new Date());
  let msg = '';
  if (t === 'permission'){ if (b.permission.used >= 4) msg = `You have already written 4 permissions in ${b.permission.period}. This one would be the ${b.permission.used + 1}th.`; }
  else {
    const want = Number($('#lv-days').value) || 0; const left = b[t].total - b[t].used;
    if (want > left) msg = `This is ${fmtNum(want)} days but only ${fmtNum(Math.max(0, left))} ${TYPES[t].toLowerCase()} days are left.`;
  }
  w.textContent = msg; w.hidden = !msg;
}
function resetForm(){ $('#lv-start').value = toISO(new Date()); $('#lv-end').value = toISO(new Date()); daysTouched = false; $('#lv-note').value = ''; $('#lv-cert').checked = false; $('#lv-from').value = ''; $('#lv-to').value = ''; syncForm(); }
form.addEventListener('change', e => { if (e.target.id === 'lv-days') daysTouched = true; if (e.target.id === 'lv-start' || e.target.id === 'lv-end') daysTouched = false; syncForm(); });
form.addEventListener('input', e => { if (e.target.id === 'lv-days'){ daysTouched = true; checkWarn(); } });
form.addEventListener('submit', async e => {
  e.preventDefault();
  const status = (e.submitter && e.submitter.name === 'submit') ? 'submitted' : 'draft';
  const t = lvType();
  const rec = { type:t, start: $('#lv-start').value, status, note: $('#lv-note').value.trim() };
  if (t === 'permission'){ rec.timeFrom = $('#lv-from').value; rec.timeTo = $('#lv-to').value; }
  else { rec.end = $('#lv-end').value || rec.start; rec.days = Number($('#lv-days').value) || undefined; if (t === 'sick') rec.certificate = $('#lv-cert').checked; }
  const check = Core.validateRecord(rec); if (!check.ok){ toast(check.error); return; }
  try { await createLeave(rec); toast(status === 'submitted' ? `${TYPES[t]} saved and submitted.` : `${TYPES[t]} saved as a draft. The manager will remind you to submit it.`); resetForm(); }
  catch(x){ if (!x.quiet) toast(x.message); }
  refresh();
});

/* ------------------------------------------------------------------ Paste a WhatsApp message */
let lastParsed = null;
async function readWhatsApp(){
  const text = $('#wa-in').value.trim();
  if (!text){ toast('Paste a message first.'); $('#wa-in').focus(); return; }
  const btn = $('#wa-read'); btn.disabled = true; btn.textContent = 'Reading…';
  let parsed = null, by = 'local';
  try { const r = await api('POST', '/api/parse', { text }); parsed = r.parsed; by = r.by; }
  catch(e){ if (e.quiet) { btn.disabled = false; btn.textContent = 'Read message'; return; } parsed = Core.normalizeParsed(Core.parseMessage(text)); }
  btn.disabled = false; btn.textContent = 'Read message';
  lastParsed = parsed;
  const dl = $('#wa-parsed'); dl.replaceChildren();
  const add = (k, v) => dl.append(el('dt', { text:k }), el('dd', { text:v }));
  add('Type', parsed.type === 'unknown' ? 'Not clear. Pick it in the form.' : TYPES[parsed.type]);
  if (parsed.type === 'permission'){ add('Date', fmtDate(parsed.start)); add('Time', parsed.timeFrom ? `${fmtTime(parsed.timeFrom)}${parsed.timeTo ? ' – ' + fmtTime(parsed.timeTo) : ''}` : 'Not given'); }
  else { add('Dates', `${fmtDate(parsed.start)}${parsed.end !== parsed.start ? ' → ' + fmtDate(parsed.end) : ''}`); add('Days', fmtNum(parsed.days)); }
  if (parsed.note) add('Note', parsed.note);
  if (parsed.type === 'sick') add('Certificate', parsed.certificate ? 'Handed in' : 'Not yet');
  $('#wa-how').textContent = by === 'claude' ? 'Read by Claude. Check the details before adding.' : 'Read by the built-in reader. Check the details before adding.';
  $('#wa-result').hidden = false;
  $('#wa-draft').disabled = $('#wa-submit').disabled = parsed.type === 'unknown';
}
async function addParsed(status){
  const p = lastParsed; if (!p || p.type === 'unknown') return;
  try { await createLeave(Object.assign({}, p, { status, source:'whatsapp' })); toast(`${TYPES[p.type]} added ${status === 'submitted' ? 'and submitted' : 'as a draft'}.`); $('#wa-result').hidden = true; $('#wa-in').value = ''; lastParsed = null; }
  catch(e){ if (!e.quiet) toast(e.message); }
  refresh();
}
function editParsed(){
  const p = lastParsed; if (!p) return;
  if (p.type !== 'unknown') setType(p.type);
  $('#lv-start').value = p.start; $('#lv-end').value = p.end; $('#lv-days').value = p.days || ''; daysTouched = !!p.days;
  $('#lv-from').value = p.timeFrom; $('#lv-to').value = p.timeTo; $('#lv-note').value = p.note; $('#lv-cert').checked = p.certificate;
  syncForm(); form.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block:'start' });
}

/* ------------------------------------------------------------------ Manager */
function openForm(type){
  selectFloor(3); setType(type); $('#lv-start').value = toISO(new Date()); $('#lv-end').value = toISO(new Date()); daysTouched = false; syncForm();
  setTimeout(() => form.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block:'start' }), 50);
}
const ACTIONS = {
  submitAll: { label:'Submit all', fn: () => act(api('POST', '/api/leaves/submit-all'), 'Your drafts are submitted.') },
  writePermission: { label:'Write a permission', fn: () => openForm('permission') },
  certificate: { label:'Handed in', fn: id => act(patchLeave(id, { certificate:true }), 'Certificate recorded.') },
  goAdmin: { label:'Go to the 3rd floor', fn: () => selectFloor(3, { scroll:true }) },
};
function renderManager(){
  const now = new Date();
  $('#rem-date').textContent = now.toLocaleDateString('en-GB', { weekday:'long', day:'numeric', month:'long' });
  const ul = $('#rems'); ul.replaceChildren();
  if (!S.loaded) ul.append(el('li', {}, el('span', { class:'sev note', text:'Loading' }), el('p', { text:'Opening your file…' })));
  else for (const r of Core.reminders(S.records, S.profile, now)){
    const li = el('li', {}, el('span', { class:'sev ' + r.sev, text: r.label }), el('p', { text: r.text }));
    const a = r.action && ACTIONS[r.action];
    if (a) li.append(el('button', { class:'btn small' + (r.sev === 'act' ? ' primary' : ''), type:'button', text: a.label, onclick: () => a.fn(r.id) }));
    ul.append(li);
  }
  const d = $('#drafts'); d.replaceChildren();
  const drafts = S.records.filter(r => r.status === 'draft').sort(Core.sortRecs);
  $('#submit-all').hidden = drafts.length < 2;
  if (!drafts.length) d.append(el('div', { class:'empty-state', text: S.loaded ? 'Nothing waiting. Every paper you wrote has been submitted.' : 'Opening your file…' }));
  else drafts.forEach(r => d.append(recordRow(r, 'drafts')));
  renderWhatsAppOut();
}
function renderWhatsAppOut(){
  const text = Core.updateText(S.records, S.profile, new Date());
  $('#wa-preview').textContent = text;
  const wa = S.config && S.config.whatsapp;
  const on = !!(wa && wa.configured);
  const pill = $('#wa-status'); pill.textContent = on ? 'Connected' : 'Not connected'; pill.className = 'pill ' + (on ? 'on' : 'off');
  const dayNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  $('#wa-status-text').textContent = on
    ? `Messages from your number (${wa.owner}) are read automatically and answered. The manager sends a reminder at ${wa.reminderTime} (${S.config.timeZone}) on ${wa.reminderDays.length === 7 ? 'every day' : wa.reminderDays.map(d => dayNames[d]).join(', ')}. Text HELP to the hospital number to see the commands.`
    : 'The WhatsApp bot is not set up on the server yet. You can still send this update yourself.';
  $('#wa-send').hidden = !on; $('#wa-phone-wrap').hidden = on;
  const tg = S.config && S.config.telegram;
  const tgOn = !!(tg && tg.configured && tg.ownerSet);
  const apps = [on && 'the hospital WhatsApp number', tgOn && 'your Telegram bot'].filter(Boolean).join(' or ');
  const direct = $('#wa-direct'); direct.hidden = !apps; direct.textContent = apps ? `You can also send your leave straight to ${apps}; it is saved here as a draft.` : '';
  const tgPill = $('#tg-status'); tgPill.textContent = tgOn ? 'Connected' : tg && tg.configured ? 'Waiting for you' : 'Not connected'; tgPill.className = 'pill ' + (tgOn ? 'on' : 'off');
  $('#tg-status-text').textContent = tgOn
    ? `Your bot answers your messages (account ${tg.owner}) and sends the daily reminder at ${S.config.whatsapp.reminderTime} (${S.config.timeZone}). Tap /help in the bot to see the commands.`
    : tg && tg.configured
      ? 'The bot is running but has no owner yet. Send it any message: it replies with your Telegram ID. Put that ID in TELEGRAM_OWNER_ID in the server settings and restart the app.'
      : 'Make a bot with @BotFather in Telegram, put its token in TELEGRAM_BOT_TOKEN in the server settings, and restart the app.';
  $('#tg-send').hidden = !tgOn;
  const digits = String((S.profile && S.profile.phone) || '').replace(/\D/g, '');
  $('#wa-open').href = `https://wa.me/${on ? '' : digits}?text=${encodeURIComponent(text)}`;
  $('#wa-open').hidden = on;
  $('#wa-fine').textContent = on
    ? 'Send it now to get this update in your WhatsApp chat. WhatsApp allows it within 24 hours of your last message to the hospital number.'
    : 'WhatsApp opens with your update already typed. Press send to deliver it. If WhatsApp does not open, copy the message instead.';
  const ph = $('#wa-phone'); if (document.activeElement !== ph) ph.value = (S.profile && S.profile.phone) || '';
}
$('#wa-phone').addEventListener('change', e => act(api('PUT', '/api/profile', { phone: e.target.value.trim() }), e.target.value.trim() ? 'Number saved.' : 'Number removed.'));
$('#wa-send').addEventListener('click', async () => {
  const b = $('#wa-send'); b.disabled = true; b.textContent = 'Sending…';
  try { await api('POST', '/api/whatsapp/send-update'); toast('Sent to your WhatsApp.'); } catch(e){ if (!e.quiet) toast(e.message); }
  b.disabled = false; b.textContent = 'Send to my WhatsApp now';
});
$('#tg-send').addEventListener('click', async () => {
  const b = $('#tg-send'); b.disabled = true; b.textContent = 'Sending…';
  try { await api('POST', '/api/telegram/send-update'); toast('Sent to your Telegram.'); } catch(e){ if (!e.quiet) toast(e.message); }
  b.disabled = false; b.textContent = 'Send this update to my Telegram';
});
$('#wa-copy').addEventListener('click', () => {
  const text = $('#wa-preview').textContent;
  const fallback = () => { const r = document.createRange(); r.selectNodeContents($('#wa-preview')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); toast('Selected. Copy it with your device’s copy command.'); };
  try { navigator.clipboard.writeText(text).then(() => toast('Message copied.'), fallback); } catch(e){ fallback(); }
});

/* ------------------------------------------------------------------ Monthly stat (a Markdown file) */
/* Small, safe Markdown renderer: headings, paragraphs, lists (with sub-items), tables, code, links (https only), bold, italic.
   Everything is set as text, never as HTML. */
function mdInline(node, text){
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https:\/\/[^)\s]+\)|https:\/\/[^\s)<>]+|\*[^*\s][^*]*\*)/g;
  let last = 0, m;
  while ((m = re.exec(text))){
    if (m.index > last) node.append(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('**')) node.append(mdInline(el('strong'), t.slice(2, -2)));
    else if (t.startsWith('`')) node.append(el('code', { text: t.slice(1, -1) }));
    else if (t.startsWith('[')){ const l = /^\[([^\]]+)\]\((https:\/\/[^)\s]+)\)$/.exec(t); node.append(el('a', { href: l[2], target:'_blank', rel:'noopener', text: l[1] })); }
    else if (t.startsWith('https://')) node.append(el('a', { href: t, target:'_blank', rel:'noopener', text: t }));
    else node.append(mdInline(el('em'), t.slice(1, -1)));
    last = m.index + t.length;
  }
  if (last < text.length) node.append(text.slice(last));
  return node;
}
function renderMarkdown(md, box){
  box.replaceChildren();
  const lines = String(md).replace(/\r/g, '').split('\n');
  const item = /^([-*]|\d+\.)\s+/, sub = /^\s{2,}([-*]|\d+\.)\s+/;
  const cells = r => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
  let i = 0;
  while (i < lines.length){
    const line = lines[i]; let m;
    if (!line.trim()){ i++; continue; }
    if (/^```/.test(line)){ const buf = []; i++; while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]); i++; box.append(el('pre', {}, el('code', { text: buf.join('\n') }))); continue; }
    if ((m = /^(#{1,3})\s+(.*)$/.exec(line))){ box.append(mdInline(el('h' + (m[1].length + 2)), m[2])); i++; continue; }
    if (/^\s*(---|\*\*\*)\s*$/.test(line)){ box.append(el('hr')); i++; continue; }
    if (/^\s*\|/.test(line)){
      const rows = []; while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(lines[i++]);
      let body = rows.slice(1); if (body[0] && /^[\s|:-]+$/.test(body[0])) body = body.slice(1);
      const head = cells(rows[0]); const table = el('table');
      if (head.some(Boolean)) table.append(el('thead', {}, el('tr', {}, ...head.map(c => mdInline(el('th'), c)))));
      table.append(el('tbody', {}, ...body.map(r => el('tr', {}, ...cells(r).map(c => mdInline(el('td'), c))))));
      box.append(el('div', { class:'doc-table' }, table)); continue;
    }
    if (item.test(line)){
      const list = el(/^\d+\./.test(line) ? 'ol' : 'ul');
      while (i < lines.length && item.test(lines[i])){
        const li = mdInline(el('li'), lines[i].replace(item, '')); i++;
        if (i < lines.length && sub.test(lines[i])){
          const inner = el(/^\s*\d+\./.test(lines[i]) ? 'ol' : 'ul');
          while (i < lines.length && sub.test(lines[i])) inner.append(mdInline(el('li'), lines[i++].replace(sub, '')));
          li.append(inner);
        }
        list.append(li);
      }
      box.append(list); continue;
    }
    const buf = [line]; i++;
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|```|\s*\||\s*---\s*$)/.test(lines[i]) && !item.test(lines[i])) buf.push(lines[i++]);
    box.append(mdInline(el('p'), buf.join(' ')));
  }
}
let mstatLoaded = false;
async function loadMonthlyStat(){
  if (mstatLoaded) return;
  try {
    const res = await fetch('/api/docs/monthly-stat', { credentials:'same-origin' });
    if (res.status === 401) return; // shown after sign-in
    if (!res.ok) throw new Error('missing');
    renderMarkdown(await res.text(), $('#mstat-doc')); mstatLoaded = true;
  } catch(e){ $('#mstat-doc').replaceChildren(el('p', { class:'card-sub', text:'The Monthly stat file could not be opened.' })); }
}
$('#mstat-toggle').addEventListener('click', () => {
  const w = $('#mstat-wrap'); const open = !w.classList.contains('open');
  w.classList.toggle('open', open); $('#mstat-toggle').setAttribute('aria-expanded', String(open));
  $('#mstat-toggle').textContent = open ? 'إخفاء · Show less' : 'عرض الملف كامل · Show all';
  if (!open) $('#mstat-card').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block:'start' });
});

/* ------------------------------------------------------------------ Claude API key */
function renderAI(){
  const k = S.config && S.config.claudeKey; const on = !!(S.config && S.config.claude);
  const pill = $('#ai-status'); pill.textContent = on ? 'Connected' : 'Not connected'; pill.className = 'pill ' + (on ? 'on' : 'off');
  $('#ai-status-text').textContent = !S.config ? '' : on
    ? `The AI agent, the lab reader and THINK are on (${k.model}). Key ending …${k.ending || '????'}, ${k.source === 'website' ? 'added on this website' : 'from the server settings file'}. Paste a new key below to replace it.`
    : 'Paste your Claude API key to turn on the AI agent in Telegram and WhatsApp, the lab reader, and THINK.';
  $('#ai-remove').hidden = !(k && k.source === 'website');
  // Until a key is added, show this box first on the 4th floor so it is easy to find; afterwards it moves to the bottom.
  if (S.config){
    const card = $('#ai-card-head').closest('.card'), pane = card.closest('.pane'), roster = pane.querySelector('[data-roster="4"]').closest('.card');
    const target = on ? roster : pane.children[1];
    if (target !== card && card.nextElementSibling !== target) pane.insertBefore(card, target);
  }
}
async function waitForRestart(){
  for (let i = 0; i < 20; i++){
    await new Promise(r => setTimeout(r, 1500));
    try { const r = await fetch('/healthz', { cache:'no-store' }); if (r.ok) break; } catch(e){}
  }
  await refresh();
}
$('#ai-form').addEventListener('submit', async e => {
  e.preventDefault();
  const key = $('#ai-key').value.trim();
  if (!key){ toast('Paste your Claude API key first.'); $('#ai-key').focus(); return; }
  const b = $('#ai-save'); b.disabled = true; b.textContent = 'Checking the key…';
  try {
    const r = await api('PUT', '/api/claude-key', { key });
    $('#ai-key').value = '';
    toast(`Key …${r.ending} works. Restarting the app to use it…`);
    b.textContent = 'Restarting…';
    await waitForRestart();
    toast('Claude is connected.');
  } catch(x){ if (!x.quiet) toast(x.message); }
  b.disabled = false; b.textContent = 'Save key';
});
$('#ai-remove').addEventListener('click', async () => {
  const b = $('#ai-remove');
  if (b.dataset.armed !== '1'){ b.dataset.armed = '1'; b.textContent = 'Confirm remove'; b.classList.add('danger'); setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Remove key'; b.classList.remove('danger'); }, 4000); return; }
  b.disabled = true;
  try { await api('DELETE', '/api/claude-key'); toast('Key removed. Restarting…'); await waitForRestart(); } catch(x){ if (!x.quiet) toast(x.message); }
  b.disabled = false; b.dataset.armed = ''; b.textContent = 'Remove key'; b.classList.remove('danger');
});

/* ------------------------------------------------------------------ My reminders */
function renderMyReminders(){
  const ul = $('#myrems'); ul.replaceChildren();
  $('#myrem-count').textContent = S.reminders.length ? `${S.reminders.length} coming up` : '';
  if (!S.loaded) return;
  if (!S.reminders.length){ ul.append(el('li', {}, el('span', { class:'sev note', text:'Empty' }), el('p', { text:'No reminders yet. Add one below or tell the bot.' }))); return; }
  for (const r of S.reminders.slice(0, 20)){
    const d = new Date(r.dueAt);
    const when = `${d.toLocaleDateString('en-GB', { weekday:'short', day:'numeric', month:'short' })} · ${r.due.slice(11)}`;
    const li = el('li', {}, el('span', { class:'sev note', text: when }),
      el('p', {}, r.text, r.repeat !== 'none' ? el('span', { class:'fine', text: ` · ${({ daily:'every day', workdays:'every work day', weekly:'every week', monthly:'every month', yearly:'every year' })[r.repeat]}` }) : null),
      el('span', { class:'actions' },
        el('button', { class:'btn small', type:'button', text:'Done', onclick: () => act(api('PATCH', `/api/reminders/${encodeURIComponent(r.id)}`, { status:'done' }), 'Marked as done.') }),
        el('button', { class:'btn small', type:'button', text:'Delete', onclick: () => act(api('DELETE', `/api/reminders/${encodeURIComponent(r.id)}`), 'Reminder deleted.') })));
    ul.append(li);
  }
}
$('#myrem-form').addEventListener('submit', async e => {
  e.preventDefault();
  const text = $('#myrem-text').value.trim(), due = $('#myrem-due').value;
  if (!text){ toast('Write what the reminder is about.'); $('#myrem-text').focus(); return; }
  if (!due){ toast('Choose when.'); $('#myrem-due').focus(); return; }
  try { await api('POST', '/api/reminders', { text, due: due.replace('T', ' ').slice(0, 16), repeat: $('#myrem-repeat').value }); toast('Reminder added.'); $('#myrem-text').value = ''; $('#myrem-due').value = ''; $('#myrem-repeat').value = 'none'; }
  catch(x){ if (!x.quiet) toast(x.message); }
  refresh();
});

/* ------------------------------------------------------------------ Lab reader */
const EXAMPLE_REPORT = `EXAMPLE REPORT (not yours)
URINE CULTURE & SENSITIVITY
Specimen: Midstream urine        Collected: 28 Nov 2026
Urinalysis microscopy:
  WBC (pus cells)   50-100 /HPF    (ref 0-5)
  RBC                5-10 /HPF     (ref 0-2)
  Epithelial cells   Few
  Nitrite            Positive
Gram stain: Gram-negative bacilli
Culture: Escherichia coli   >100,000 CFU/mL
Antibiotic sensitivity:
  Ampicillin                       R
  Amoxicillin-clavulanate          S
  Ciprofloxacin                    R
  Nitrofurantoin                   S
  Trimethoprim-sulfamethoxazole    R
  Ceftriaxone                      S
  Fosfomycin                       S
ESBL screen: Negative`;
function inlineMd(node, text){
  for (const p of text.split(/(\*\*[^*]+\*\*)/g)){
    if (/^\*\*[^*]+\*\*$/.test(p)) node.append(el('strong', { text: p.slice(2, -2) }));
    else if (p) node.append(document.createTextNode(p));
  }
  return node;
}
function renderMd(box, md){
  box.replaceChildren(); box.classList.remove('empty'); let list = null;
  for (const raw of md.split('\n')){
    const line = raw.trimEnd();
    if (/^#{1,4}\s+/.test(line)){ list = null; box.append(inlineMd(el('h4'), line.replace(/^#{1,4}\s+/, ''))); }
    else if (/^\s*[-*•]\s+/.test(line)){ if (!list){ list = el('ul'); box.append(list); } list.append(inlineMd(el('li'), line.replace(/^\s*[-*•]\s+/, ''))); }
    else if (!line.trim()) list = null;
    else { list = null; box.append(inlineMd(el('p'), line)); }
  }
}
const readFileB64 = file => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(new Error('That photo could not be read.')); r.readAsDataURL(file); });
async function readLab(){
  const text = $('#lab-in').value.trim(); const file = $('#lab-photo').files[0]; const out = $('#lab-out');
  if (!text && !file){ toast('Paste a report or add a photo first.'); $('#lab-in').focus(); return; }
  if (file && file.size > 5 * 1024 * 1024){ toast('That photo is too large. Use one under 5 MB.'); return; }
  $('#lab-go').disabled = true; out.classList.add('empty'); out.textContent = 'Reading the report… this can take up to a minute.';
  try {
    const body = { text };
    if (file) body.image = { mediaType: file.type, data: await readFileB64(file) };
    const r = await api('POST', '/api/lab/read', body);
    renderMd(out, r.text);
    if (r.truncated) out.append(el('p', { class:'fine', text:'The explanation was cut short. Try pasting a shorter part of the report.' }));
  } catch(e){ out.classList.add('empty'); out.textContent = e.quiet ? 'Sign in to use the reader.' : e.message; }
  $('#lab-go').disabled = false;
}
$('#lab-go').addEventListener('click', readLab);
$('#lab-stop').hidden = true;
$('#lab-example').addEventListener('click', () => { $('#lab-in').value = EXAMPLE_REPORT; $('#lab-in').focus(); });

/* ------------------------------------------------------------------ Render */
function renderAll(){
  renderBalances($('#bal-full'), false); renderBalances($('#bal-mini'), true);
  $('#bal-period').textContent = `${new Date().getFullYear()} · permissions reset monthly`;
  renderRecords(); renderManager(); renderMyReminders(); renderAI();
  if (S.loaded) loadMonthlyStat();
  $$('[data-syncnote]').forEach(p => { p.textContent = S.note; p.classList.toggle('bad', !!S.noteBad); });
  const claudeOn = !!(S.config && S.config.claude);
  $('#lab-photo-wrap').hidden = !claudeOn;
  if (S.config && !claudeOn && $('#lab-out').classList.contains('empty')) $('#lab-out').textContent = 'The reader needs Claude. Add your Claude API key on the 4th floor, in the Claude AI card.';
}

/* ------------------------------------------------------------------ Boot */
buildDirectory();
$('#help-q').addEventListener('change', renderHelp); renderHelp();
const heliBtn = $('#btn-heli');
if (heliBtn) heliBtn.addEventListener('click', () => { selectFloor('all'); if (tower && tower.emergency) tower.emergency(); });
resetForm(); renderAll(); refresh();
$('#wa-read').addEventListener('click', readWhatsApp);
$('#wa-draft').addEventListener('click', () => addParsed('draft'));
$('#wa-submit').addEventListener('click', () => addParsed('submitted'));
$('#wa-edit').addEventListener('click', editParsed);
$('#submit-all').addEventListener('click', ACTIONS.submitAll.fn);
// Papers sent on WhatsApp show up here without reloading.
setInterval(() => { if (document.visibilityState === 'visible' && $('#login').hidden) refresh(); }, 60000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && $('#login').hidden) refresh(); });
const fontsReady = (document.fonts && document.fonts.load) ? Promise.race([Promise.all([document.fonts.load('700 48px "Barlow Condensed"'), document.fonts.load('600 48px "Barlow Condensed"')]), new Promise(r => setTimeout(r, 1500))]) : Promise.resolve();
fontsReady.catch(() => {}).then(() => {
  try { tower = window.buildTower($('#scene'), FLOORS, reduceMotion); } catch(e){ console.error(e); $('#scene').append(el('div', { class:'scene-error', text:'The 3D model could not load. The floor tools on the right still work.' })); }
  window.__tower = tower;
  fromHash();
});
})();
