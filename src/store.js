'use strict';
/* Storage for one person's leave papers.
   Postgres when DATABASE_URL is set (DigitalOcean managed database); a JSON file otherwise (local development). */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const newId = () => 'r' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
const PROFILE_DEFAULT = { annualEntitlement: 30, phone: '' };

/* ---------------- Postgres ---------------- */
const OWN_SCHEMA = 'hospital_tower';

const schemaSql = s => `
create table if not exists ${s}.leaves (
  id           text primary key,
  type         text not null check (type in ('sick','annual','casual','permission')),
  start_date   date not null,
  end_date     date not null,
  days         numeric(5,1) not null default 0 check (days >= 0),
  time_from    text not null default '',
  time_to      text not null default '',
  note         text not null default '',
  status       text not null check (status in ('draft','submitted','approved')),
  certificate  boolean not null default false,
  source       text not null default 'web',
  created_at   timestamptz not null default now(),
  submitted_at timestamptz,
  approved_at  timestamptz,
  constraint leaves_dates_ok check (end_date >= start_date)
);
create index if not exists leaves_start_idx on ${s}.leaves (start_date);
-- Which chat app a paper came from. Older installs allowed only web and whatsapp.
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'leaves_source_check'
                 and conrelid = '${s}.leaves'::regclass and pg_get_constraintdef(oid) like '%telegram%') then
    alter table ${s}.leaves drop constraint if exists leaves_source_check;
    alter table ${s}.leaves add constraint leaves_source_check check (source in ('web','whatsapp','telegram'));
  end if;
end $$;
create table if not exists ${s}.settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists ${s}.wa_seen (
  id      text primary key,
  seen_at timestamptz not null default now()
);
create index if not exists wa_seen_at_idx on ${s}.wa_seen (seen_at);
create table if not exists ${s}.reminders (
  id           text primary key,
  text         text not null,
  due_at       timestamptz not null,
  repeat       text not null default 'none' check (repeat in ('none','daily','workdays','weekly','monthly','yearly')),
  status       text not null default 'pending' check (status in ('pending','done','cancelled')),
  source       text not null default 'web',
  created_at   timestamptz not null default now(),
  last_sent_at timestamptz
);
create index if not exists reminders_due_idx on ${s}.reminders (status, due_at);
`;

const { localString } = require('./reminders');
function rowToReminder(r) {
  const due = new Date(r.due_at);
  return { id: r.id, text: r.text, dueAt: due.toISOString(), due: localString(due), repeat: r.repeat, status: r.status, source: r.source,
    createdAt: r.created_at && new Date(r.created_at).toISOString(), lastSentAt: r.last_sent_at ? new Date(r.last_sent_at).toISOString() : null };
}

function rowToRec(r) {
  return {
    id: r.id, type: r.type, start: r.start_date, end: r.end_date, days: Number(r.days),
    timeFrom: r.time_from, timeTo: r.time_to, note: r.note, status: r.status, certificate: r.certificate, source: r.source,
    createdAt: r.created_at && r.created_at.toISOString(), submittedAt: r.submitted_at && r.submitted_at.toISOString(),
    approvedAt: r.approved_at && r.approved_at.toISOString(),
  };
}

/* Where the tables live. PostgreSQL 15+ no longer lets every user create tables in "public"
   (DigitalOcean dev databases hit this), so fall back to the app's own schema. */
async function chooseSchema(pool, log) {
  const info = (await pool.query(`
    select current_user as usr, current_database() as dbname,
      coalesce((select has_schema_privilege(oid, 'CREATE') from pg_namespace where nspname = 'public'), false) as public_ok,
      has_database_privilege(current_database(), 'CREATE') as db_ok,
      exists (select 1 from pg_namespace where nspname = $1) as own_exists,
      exists (select 1 from pg_tables where schemaname = 'public' and tablename = 'leaves') as public_has_tables`, [OWN_SCHEMA])).rows[0];
  // Keep using "public" if the tables are already there, or if the user may create tables there.
  if (info.public_has_tables || (info.public_ok && !info.own_exists)) return 'public';
  if (!info.own_exists) {
    if (!info.db_ok) {
      throw new Error(`The database user "${info.usr}" is not allowed to create tables in database "${info.dbname}". ` +
        `Ask for GRANT CREATE ON SCHEMA public TO "${info.usr}" to be run as the database owner, or attach a database where this user owns the database.`);
    }
    await pool.query(`create schema if not exists ${OWN_SCHEMA}`);
    log.info(`[store] "public" is not writable for "${info.usr}"; created schema "${OWN_SCHEMA}" for the app's tables.`);
  }
  const ok = (await pool.query(`select has_schema_privilege($1, 'CREATE') as ok`, [OWN_SCHEMA])).rows[0].ok;
  if (!ok) throw new Error(`The database user "${info.usr}" cannot create tables in schema "${OWN_SCHEMA}".`);
  return OWN_SCHEMA;
}

async function createPgStore({ databaseUrl, caCert, log = console }) {
  const { Pool, types } = require('pg');
  types.setTypeParser(1082, v => v); // date -> 'YYYY-MM-DD', never shifted by time zone
  const url = new URL(databaseUrl);
  const wantsSsl = (url.searchParams.get('sslmode') || '') !== '' && url.searchParams.get('sslmode') !== 'disable';
  url.searchParams.delete('sslmode'); // pass TLS settings explicitly so the URL can't override them
  const ssl = caCert ? { ca: caCert, rejectUnauthorized: true } : wantsSsl ? { rejectUnauthorized: false } : false;
  if (wantsSsl && !caCert) log.warn('[store] DATABASE_CA_CERT is not set: the database connection is encrypted but its certificate is not verified.');
  const pool = new Pool({ connectionString: url.toString(), ssl, max: 5, idleTimeoutMillis: 30000, connectionTimeoutMillis: 10000 });
  pool.on('error', e => log.error('[store] idle client error', e.message));
  const schema = await chooseSchema(pool, log);
  const S = `"${schema}"`; // a fixed name chosen above, never user input
  await pool.query(schemaSql(S));
  const one = async (sql, params) => (await pool.query(sql, params)).rows[0];

  return {
    kind: 'postgres',
    schema,
    async ping() { await pool.query('select 1'); },
    async listLeaves() {
      const { rows } = await pool.query(`select * from ${S}.leaves order by start_date desc, created_at desc limit 2000`);
      return rows.map(rowToRec);
    },
    async getLeave(id) { const r = await one(`select * from ${S}.leaves where id = $1`, [id]); return r ? rowToRec(r) : null; },
    async createLeave(v, source) {
      const now = new Date();
      const r = await one(`insert into ${S}.leaves (id, type, start_date, end_date, days, time_from, time_to, note, status, certificate, source, created_at, submitted_at)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning *`,
        [newId(), v.type, v.start, v.end, v.days, v.timeFrom || '', v.timeTo || '', v.note || '', v.status, !!v.certificate, source, now, v.status === 'submitted' ? now : null]);
      return rowToRec(r);
    },
    async updateLeave(id, patch) {
      const sets = [], params = [id];
      if (patch.status) { params.push(patch.status); sets.push(`status = $${params.length}`);
        if (patch.status === 'submitted') sets.push('submitted_at = coalesce(submitted_at, now())');
        if (patch.status === 'approved') sets.push('approved_at = coalesce(approved_at, now())', 'submitted_at = coalesce(submitted_at, now())'); }
      if (typeof patch.certificate === 'boolean') { params.push(patch.certificate); sets.push(`certificate = $${params.length}`); }
      if (!sets.length) return this.getLeave(id);
      const r = await one(`update ${S}.leaves set ${sets.join(', ')} where id = $1 returning *`, params);
      return r ? rowToRec(r) : null;
    },
    async submitAllDrafts() {
      const { rows } = await pool.query(`update ${S}.leaves set status = 'submitted', submitted_at = now() where status = 'draft' returning *`);
      return rows.map(rowToRec);
    },
    async deleteLeave(id) { const { rowCount } = await pool.query(`delete from ${S}.leaves where id = $1`, [id]); return rowCount > 0; },
    async lastDraftFrom(source) { const r = await one(`select * from ${S}.leaves where source = $1 and status = 'draft' order by created_at desc limit 1`, [source]); return r ? rowToRec(r) : null; },
    async getSetting(key, fallback) { const r = await one(`select value from ${S}.settings where key = $1`, [key]); return r ? r.value : fallback; },
    async setSetting(key, value) {
      await pool.query(`insert into ${S}.settings (key, value, updated_at) values ($1, $2, now())
        on conflict (key) do update set value = excluded.value, updated_at = now()`, [key, JSON.stringify(value)]);
    },
    /* Records a WhatsApp message id. Returns false when it was already seen (Meta retries deliveries). */
    async markSeen(id) {
      const { rowCount } = await pool.query(`insert into ${S}.wa_seen (id) values ($1) on conflict do nothing`, [id]);
      if (Math.random() < 0.05) pool.query(`delete from ${S}.wa_seen where seen_at < now() - interval '30 days'`).catch(() => {});
      return rowCount === 1;
    },
    /* ---- reminders ---- */
    async createReminder(v, source) {
      return rowToReminder(await one(`insert into ${S}.reminders (id, text, due_at, repeat, source) values ($1,$2,$3,$4,$5) returning *`,
        [newId(), v.text, v.dueAt, v.repeat || 'none', source || 'web']));
    },
    async listReminders({ includeDone = false } = {}) {
      const { rows } = await pool.query(`select * from ${S}.reminders ${includeDone ? '' : "where status = 'pending'"} order by (status = 'pending') desc, due_at asc limit 500`);
      return rows.map(rowToReminder);
    },
    async getReminder(id) { const r = await one(`select * from ${S}.reminders where id = $1`, [id]); return r ? rowToReminder(r) : null; },
    async updateReminder(id, patch) {
      const sets = [], params = [id];
      if (patch.status) { params.push(patch.status); sets.push(`status = $${params.length}`); }
      if (patch.dueAt) { params.push(patch.dueAt); sets.push(`due_at = $${params.length}`); }
      if (patch.text) { params.push(patch.text); sets.push(`text = $${params.length}`); }
      if (patch.repeat) { params.push(patch.repeat); sets.push(`repeat = $${params.length}`); }
      if (!sets.length) return this.getReminder(id);
      const r = await one(`update ${S}.reminders set ${sets.join(', ')} where id = $1 returning *`, params);
      return r ? rowToReminder(r) : null;
    },
    async deleteReminder(id) { const { rowCount } = await pool.query(`delete from ${S}.reminders where id = $1`, [id]); return rowCount > 0; },
    async dueReminders(at) {
      const { rows } = await pool.query(`select * from ${S}.reminders where status = 'pending' and due_at <= $1 order by due_at asc limit 50`, [at]);
      return rows.map(rowToReminder);
    },
    /* After sending: move a repeating reminder to its next time, or mark it done. Only if nobody changed it meanwhile. */
    async markReminderSent(id, expectedDueAt, nextDueAt) {
      const r = await one(`update ${S}.reminders set last_sent_at = now(), due_at = coalesce($3, due_at),
        status = case when $3::timestamptz is null then 'done' else status end
        where id = $1 and status = 'pending' and due_at = $2 returning *`, [id, new Date(expectedDueAt), nextDueAt]);
      return r ? rowToReminder(r) : null;
    },
    async close() { await pool.end(); },
  };
}

/* ---------------- JSON file (development only) ---------------- */
async function createFileStore({ file }) {
  const abs = path.resolve(file);
  let data = { leaves: [], settings: {}, seen: {}, reminders: [] };
  try { data = Object.assign(data, JSON.parse(fs.readFileSync(abs, 'utf8'))); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  let chain = Promise.resolve();
  const save = () => (chain = chain.then(async () => {
    await fs.promises.mkdir(path.dirname(abs), { recursive: true });
    const tmp = abs + '.tmp';
    await fs.promises.writeFile(tmp, JSON.stringify(data, null, 1));
    await fs.promises.rename(tmp, abs);
  }));
  const clone = o => JSON.parse(JSON.stringify(o));
  const sorted = () => data.leaves.slice().sort((a, b) => b.start.localeCompare(a.start) || b.createdAt.localeCompare(a.createdAt));
  return {
    kind: 'file',
    async ping() {},
    async listLeaves() { return clone(sorted()); },
    async getLeave(id) { const r = data.leaves.find(x => x.id === id); return r ? clone(r) : null; },
    async createLeave(v, source) {
      const now = new Date().toISOString();
      const rec = { id: newId(), type: v.type, start: v.start, end: v.end, days: v.days, timeFrom: v.timeFrom || '', timeTo: v.timeTo || '', note: v.note || '',
        status: v.status, certificate: !!v.certificate, source, createdAt: now, submittedAt: v.status === 'submitted' ? now : null, approvedAt: null };
      data.leaves.push(rec); await save(); return clone(rec);
    },
    async updateLeave(id, patch) {
      const r = data.leaves.find(x => x.id === id); if (!r) return null;
      const now = new Date().toISOString();
      if (patch.status) { r.status = patch.status; if (patch.status !== 'draft') r.submittedAt = r.submittedAt || now; if (patch.status === 'approved') r.approvedAt = r.approvedAt || now; }
      if (typeof patch.certificate === 'boolean') r.certificate = patch.certificate;
      await save(); return clone(r);
    },
    async submitAllDrafts() {
      const now = new Date().toISOString(); const done = [];
      for (const r of data.leaves) if (r.status === 'draft') { r.status = 'submitted'; r.submittedAt = now; done.push(clone(r)); }
      if (done.length) await save(); return done;
    },
    async deleteLeave(id) { const n = data.leaves.length; data.leaves = data.leaves.filter(x => x.id !== id); if (n !== data.leaves.length) { await save(); return true; } return false; },
    async lastDraftFrom(source) { const r = sorted().filter(x => x.source === source && x.status === 'draft').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]; return r ? clone(r) : null; },
    async getSetting(key, fallback) { return key in data.settings ? clone(data.settings[key]) : fallback; },
    async setSetting(key, value) { data.settings[key] = clone(value); await save(); },
    async markSeen(id) { if (data.seen[id]) return false; data.seen[id] = Date.now(); await save(); return true; },
    /* ---- reminders ---- */
    async createReminder(v, source) {
      const due = new Date(v.dueAt);
      const r = { id: newId(), text: v.text, dueAt: due.toISOString(), due: localString(due), repeat: v.repeat || 'none', status: 'pending', source: source || 'web', createdAt: new Date().toISOString(), lastSentAt: null };
      data.reminders.push(r); await save(); return clone(r);
    },
    async listReminders({ includeDone = false } = {}) {
      return clone(data.reminders.filter(r => includeDone || r.status === 'pending')
        .sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || a.dueAt.localeCompare(b.dueAt)));
    },
    async getReminder(id) { const r = data.reminders.find(x => x.id === id); return r ? clone(r) : null; },
    async updateReminder(id, patch) {
      const r = data.reminders.find(x => x.id === id); if (!r) return null;
      if (patch.status) r.status = patch.status;
      if (patch.dueAt) { const d = new Date(patch.dueAt); r.dueAt = d.toISOString(); r.due = localString(d); }
      if (patch.text) r.text = patch.text;
      if (patch.repeat) r.repeat = patch.repeat;
      await save(); return clone(r);
    },
    async deleteReminder(id) { const n = data.reminders.length; data.reminders = data.reminders.filter(x => x.id !== id); if (n !== data.reminders.length) { await save(); return true; } return false; },
    async dueReminders(at) { const t = new Date(at).toISOString(); return clone(data.reminders.filter(r => r.status === 'pending' && r.dueAt <= t).sort((a, b) => a.dueAt.localeCompare(b.dueAt))); },
    async markReminderSent(id, expectedDueAt, nextDueAt) {
      const r = data.reminders.find(x => x.id === id);
      if (!r || r.status !== 'pending' || r.dueAt !== new Date(expectedDueAt).toISOString()) return null;
      r.lastSentAt = new Date().toISOString();
      if (nextDueAt) { const d = new Date(nextDueAt); r.dueAt = d.toISOString(); r.due = localString(d); } else r.status = 'done';
      await save(); return clone(r);
    },
    async close() { await chain; },
  };
}

async function createStore(cfg) {
  if (cfg.databaseUrl) return createPgStore({ databaseUrl: cfg.databaseUrl, caCert: cfg.databaseCaCert });
  return createFileStore({ file: cfg.dataFile });
}

async function getProfile(store) { return Object.assign({}, PROFILE_DEFAULT, await store.getSetting('profile', {})); }

module.exports = { createStore, createFileStore, getProfile, PROFILE_DEFAULT };
