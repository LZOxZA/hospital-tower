'use strict';
/* Hospital Tower web service: the 3D page, the leave API, the WhatsApp webhook and the daily reminder. */
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const Core = require('./public/leave-core.js');
const { loadConfig, configProblems } = require('./src/config');
const { createStore, getProfile } = require('./src/store');
const { createWhatsApp } = require('./src/whatsapp');
const { createClaude, claudeErrorReason } = require('./src/claude');
const { createBot } = require('./src/bot');
const { createScheduler } = require('./src/scheduler');
const { createTelegram, createTelegramPoller } = require('./src/telegram');
const { createAgent } = require('./src/agent');
const Rem = require('./src/reminders');
const { appVersion } = require('./src/version');
const Keys = require('./src/keys');

const COOKIE = 'ht_session';
const SESSION_DAYS = 30;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

const TELEGRAM_OFF = { configured: false, ownerSet: false, ownerMasked: '' };

/* restart: exits so the service manager (systemd, App Platform) starts the app again with new settings. */
const restartSoon = () => setTimeout(() => process.exit(0), 700);

function createApp({ cfg, store, whatsapp, telegram = TELEGRAM_OFF, claude, bot, agent = null, log = console, now = () => new Date(), checkKey = Keys.checkKey, restart = restartSoon }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // App Platform puts one proxy in front of the app

  /* ---------- security headers ---------- */
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; style-src 'self' https://fonts.googleapis.com 'unsafe-inline'; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    });
    if (cfg.production) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  /* ---------- health ---------- */
  app.get('/healthz', async (req, res) => {
    try { await store.ping(); res.json({ ok: true, version: appVersion() }); }
    catch (e) { log.error('[health] database check failed:', e.message); res.status(503).json({ ok: false }); }
  });

  /* ---------- WhatsApp webhook (signed by Meta, no login) ---------- */
  app.get('/webhook/whatsapp', (req, res) => {
    const ok = whatsapp.configured && req.query['hub.mode'] === 'subscribe' && safeEqual(String(req.query['hub.verify_token'] || ''), whatsapp.verifyToken);
    if (!ok) return res.sendStatus(403);
    res.type('text/plain').send(String(req.query['hub.challenge'] || ''));
  });
  app.post('/webhook/whatsapp', express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
    if (!whatsapp.configured) return res.sendStatus(404);
    if (!whatsapp.verifySignature(req.body, req.get('x-hub-signature-256'))) { log.warn('[webhook] rejected a request with a bad signature'); return res.sendStatus(401); }
    let body; try { body = JSON.parse(req.body.toString('utf8')); } catch (e) { return res.sendStatus(400); }
    res.sendStatus(200); // answer Meta at once; replies are sent separately
    for (const m of whatsapp.extractMessages(body)) {
      handleIncoming(m).catch(e => log.error('[webhook] could not handle a message:', e.message));
    }
  });
  async function handleIncoming(m) {
    if (!m.id || m.from !== whatsapp.owner) { if (m.from) log.warn(`[webhook] ignored a message from ${whatsapp.mask(m.from)}; only OWNER_WHATSAPP can use the bot.`); return; }
    if (!(await store.markSeen(m.id))) return; // Meta delivered this one before
    const reply = await bot.handle(m.text);
    await whatsapp.sendText(whatsapp.owner, reply);
  }
  app.locals.handleIncoming = handleIncoming;

  /* ---------- login ---------- */
  const secret = cfg.sessionSecret || crypto.createHash('sha256').update('hospital-tower-session:' + cfg.appPassword).digest('hex');
  const sign = v => crypto.createHmac('sha256', secret).update(v).digest('base64url');
  const authOn = !!cfg.appPassword;
  if (!authOn) log.warn('[auth] APP_PASSWORD is not set: the page and API are open. Only do this on your own computer.');
  function sessionValid(req) {
    if (!authOn) return true;
    const raw = parseCookies(req.get('cookie'))[COOKIE] || '';
    const [exp, sig] = raw.split('.');
    return !!exp && !!sig && Number(exp) > Date.now() && safeEqual(sig, sign(exp));
  }
  const attempts = new Map();
  const api = express.Router();
  api.use(express.json({ limit: '8mb' }));
  api.use((req, res, next) => { // same-origin check for anything that changes data
    if (req.method === 'GET') return next();
    const origin = req.get('origin');
    if (!origin) return next();
    let host = ''; try { host = new URL(origin).host; } catch (e) { /* "null" or malformed */ }
    if (host !== req.get('host')) return res.status(403).json({ error: 'Requests must come from this site.' });
    next();
  });
  api.post('/login', (req, res) => {
    if (!authOn) return res.json({ ok: true });
    const ip = req.ip || 'x'; const t = Date.now();
    const a = (attempts.get(ip) || []).filter(x => t - x < 15 * 60 * 1000);
    if (a.length >= 10) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes and try again.' });
    a.push(t); attempts.set(ip, a);
    const pw = String((req.body && req.body.password) || '');
    if (!safeEqual(crypto.createHash('sha256').update(pw).digest('hex'), crypto.createHash('sha256').update(cfg.appPassword).digest('hex'))) {
      return res.status(401).json({ error: 'That password is not right.' });
    }
    attempts.delete(ip);
    const exp = String(Date.now() + SESSION_DAYS * 864e5);
    res.cookie(COOKIE, `${exp}.${sign(exp)}`, { httpOnly: true, secure: cfg.production, sameSite: 'strict', maxAge: SESSION_DAYS * 864e5, path: '/' });
    res.json({ ok: true });
  });
  api.post('/logout', (req, res) => { res.clearCookie(COOKIE, { path: '/' }); res.json({ ok: true }); });
  api.use((req, res, next) => sessionValid(req) ? next() : res.status(401).json({ error: 'Sign in first.', login: true }));

  /* ---------- leave papers ---------- */
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  api.get('/state', wrap(async (req, res) => {
    const [records, profile, reminders] = await Promise.all([store.listLeaves(), getProfile(store), store.listReminders()]);
    res.json({
      today: Core.toISO(now()), records, profile, reminders: reminders.map(r => Object.assign({ label: Rem.describe(r) }, r)),
      config: {
        storage: store.kind,
        whatsapp: { configured: whatsapp.configured, owner: whatsapp.ownerMasked, reminderTime: cfg.reminder.time, reminderDays: cfg.reminder.days, reminderTemplate: !!cfg.whatsapp.reminderTemplate },
        telegram: { configured: telegram.configured, ownerSet: telegram.ownerSet, owner: telegram.ownerMasked },
        claudeKey: { source: cfg.claude.keySource || (cfg.claude.enabled ? 'settings file' : null), ending: cfg.claude.keyEnding || null, model: cfg.claude.model },
        claude: !!claude, agent: !!agent, timeZone: cfg.timeZone, auth: authOn, version: appVersion(),
      },
    });
  }));
  api.post('/leaves', wrap(async (req, res) => {
    const check = Core.validateRecord(req.body, now());
    if (!check.ok) return res.status(400).json({ error: check.error });
    const source = req.body.source === 'whatsapp' ? 'whatsapp' : 'web';
    res.status(201).json(await store.createLeave(check.value, source));
  }));
  api.patch('/leaves/:id', wrap(async (req, res) => {
    const patch = {};
    if (req.body.status !== undefined) { if (!Core.STATUSES.includes(req.body.status)) return res.status(400).json({ error: 'Unknown status.' }); patch.status = req.body.status; }
    if (req.body.certificate !== undefined) patch.certificate = !!req.body.certificate;
    const rec = await store.updateLeave(String(req.params.id), patch);
    if (!rec) return res.status(404).json({ error: 'That paper was not found.' });
    res.json(rec);
  }));
  api.delete('/leaves/:id', wrap(async (req, res) => {
    if (!(await store.deleteLeave(String(req.params.id)))) return res.status(404).json({ error: 'That paper was not found.' });
    res.json({ ok: true });
  }));
  api.post('/leaves/submit-all', wrap(async (req, res) => { res.json({ submitted: (await store.submitAllDrafts()).length }); }));
  api.put('/profile', wrap(async (req, res) => {
    const cur = await getProfile(store); const next = Object.assign({}, cur);
    if (req.body.annualEntitlement !== undefined) {
      const v = Number(req.body.annualEntitlement);
      if (!(v >= 0 && v <= Core.LIMITS.maxAnnual) || Math.round(v * 2) !== v * 2) return res.status(400).json({ error: `Annual leave must be between 0 and ${Core.LIMITS.maxAnnual} days.` });
      next.annualEntitlement = v;
    }
    if (req.body.annualBalance !== undefined) {
      if (req.body.annualBalance === null) delete next.annualBalance;
      else {
        const v = Core.validateAnnualBalance(Object.assign({ date: Core.toISO(now()) }, req.body.annualBalance));
        if (!v.ok) return res.status(400).json({ error: v.error });
        next.annualBalance = v.value;
      }
    }
    if (req.body.phone !== undefined) {
      const p = String(req.body.phone).trim();
      if (p && p.replace(/\D/g, '').length < 8) return res.status(400).json({ error: 'Include the country code in the number.' });
      next.phone = p.slice(0, 32);
    }
    await store.setSetting('profile', next);
    res.json(next);
  }));

  /* ---------- reading messages and lab reports ---------- */
  api.post('/parse', wrap(async (req, res) => {
    const text = String((req.body && req.body.text) || '').trim();
    if (!text) return res.status(400).json({ error: 'Paste a message first.' });
    if (text.length > 2000) return res.status(400).json({ error: 'That message is too long. Paste just the part about your leave.' });
    const at = now();
    if (claude) {
      try { return res.json({ parsed: await claude.parseLeave(text, at), by: 'claude' }); }
      catch (e) { log.warn('[parse] Claude failed, using the built-in reader:', claudeErrorReason(e).message); }
    }
    res.json({ parsed: Core.normalizeParsed(Core.parseMessage(text, at), at), by: 'local' });
  }));
  api.post('/lab/read', wrap(async (req, res) => {
    if (!claude) return res.status(501).json({ error: 'The lab reader needs Claude. Add your Claude API key on the 4th floor, in the Claude AI card.' });
    const text = String((req.body && req.body.text) || '').trim();
    let image = null;
    if (req.body && req.body.image) {
      const { mediaType, data } = req.body.image;
      if (!IMAGE_TYPES.includes(mediaType) || typeof data !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(data)) return res.status(400).json({ error: 'Use a JPEG, PNG, WebP or GIF photo.' });
      if (data.length > 7 * 1024 * 1024) return res.status(413).json({ error: 'That photo is too large. Use one under 5 MB.' });
      image = { mediaType, data };
    }
    if (!text && !image) return res.status(400).json({ error: 'Paste a report or add a photo first.' });
    if (text.length > 30000) return res.status(400).json({ error: 'That report is too long. Paste the results section only.' });
    try { res.json(await claude.readLab({ text, image })); }
    catch (e) { const r = claudeErrorReason(e); log.warn('[lab] Claude failed:', e.message); res.status(r.status).json({ error: r.message }); }
  }));

  /* ---------- WhatsApp from the page ---------- */
  api.post('/whatsapp/send-update', wrap(async (req, res) => {
    if (!whatsapp.configured) return res.status(409).json({ error: 'WhatsApp is not set up on the server yet.' });
    const [records, profile] = await Promise.all([store.listLeaves(), getProfile(store)]);
    try { await whatsapp.sendText(whatsapp.owner, Core.updateText(records, profile, now())); res.json({ ok: true }); }
    catch (e) {
      log.error('[whatsapp] send-update failed:', e.message);
      const outside = e.graphCode === 131047; // more than 24 hours since you last wrote to the number
      res.status(502).json({ error: outside ? 'WhatsApp only allows this within 24 hours of your last message to the number. Send it any message first, then try again.' : 'WhatsApp did not accept the message. Check the server logs.' });
    }
  }));

  /* ---------- personal reminders ---------- */
  api.post('/reminders', wrap(async (req, res) => {
    const v = Rem.validateReminder(req.body || {}, now());
    if (!v.ok) return res.status(400).json({ error: v.error });
    const r = await store.createReminder(v.value, 'web');
    res.status(201).json(Object.assign({ label: Rem.describe(r) }, r));
  }));
  api.patch('/reminders/:id', wrap(async (req, res) => {
    const id = String(req.params.id); const patch = {};
    if (req.body.status !== undefined) { if (!['pending', 'done', 'cancelled'].includes(req.body.status)) return res.status(400).json({ error: 'Unknown status.' }); patch.status = req.body.status; }
    if (req.body.due !== undefined) { const d = Rem.parseLocal(req.body.due); if (!d || d < now()) return res.status(400).json({ error: 'Choose a time in the future.' }); patch.dueAt = d; patch.status = 'pending'; }
    const r = await store.updateReminder(id, patch);
    if (!r) return res.status(404).json({ error: 'That reminder was not found.' });
    res.json(Object.assign({ label: Rem.describe(r) }, r));
  }));
  api.delete('/reminders/:id', wrap(async (req, res) => {
    if (!(await store.deleteReminder(String(req.params.id)))) return res.status(404).json({ error: 'That reminder was not found.' });
    res.json({ ok: true });
  }));

  /* ---------- documents shown on the page (behind the login) ---------- */
  const DOCS = { 'monthly-stat': path.join(__dirname, 'docs', 'monthly-stat.md') };
  api.get('/docs/:name', wrap(async (req, res) => {
    const file = DOCS[req.params.name];
    if (!file) return res.status(404).json({ error: 'No such document.' });
    try { res.type('text/markdown; charset=utf-8').send(await require('fs').promises.readFile(file, 'utf8')); }
    catch (e) { res.status(404).json({ error: 'The document is missing on the server.' }); }
  }));

  /* ---------- Claude API key from the website ---------- */
  api.put('/claude-key', wrap(async (req, res) => {
    const key = String((req.body && req.body.key) || '').trim();
    if (!Keys.KEY_SHAPE.test(key)) return res.status(400).json({ error: 'That is not a Claude API key. It starts with sk-ant- and comes from console.anthropic.com → API Keys.' });
    try { await checkKey(key, cfg.claude.model); }
    catch (e) { return res.status(e.status || 502).json({ error: e.message || 'Claude could not check the key.' }); }
    await store.setSetting(Keys.SETTING, Keys.seal(cfg, key));
    log.info(`[claude] a new API key (…${key.slice(-4)}) was added on the website; restarting to use it.`);
    res.json({ ok: true, ending: key.slice(-4), restarting: true });
    restart();
  }));
  api.delete('/claude-key', wrap(async (req, res) => {
    if (!(await store.getSetting(Keys.SETTING, null))) return res.status(404).json({ error: 'No key was added on the website.' });
    await store.setSetting(Keys.SETTING, null);
    log.info('[claude] the API key added on the website was removed; restarting.');
    res.json({ ok: true, restarting: true });
    restart();
  }));

  api.post('/telegram/send-update', wrap(async (req, res) => {
    if (!telegram.configured || !telegram.ownerSet) return res.status(409).json({ error: 'Telegram is not set up on the server yet.' });
    const [records, profile] = await Promise.all([store.listLeaves(), getProfile(store)]);
    try { await telegram.sendText(telegram.ownerId, Core.updateText(records, profile, now())); res.json({ ok: true }); }
    catch (e) {
      log.error('[telegram] send-update failed:', e.message);
      res.status(502).json({ error: e.status === 403 ? 'Telegram refused: open your bot and press Start first.' : 'Telegram did not accept the message. Check the server logs.' });
    }
  }));

  app.use('/api', api);
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
  // No long caching: after an update the browser checks each file again (a quick 304 when unchanged), so new versions show at once.
  app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html', maxAge: 0, setHeaders: res => res.set('Cache-Control', 'no-cache') }));
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That is too large to send.' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request was not valid JSON.' });
    log.error('[error]', err.stack || err.message);
    res.status(500).json({ error: 'Something went wrong on the server.' });
  });
  return app;
}

function safeEqual(a, b) {
  const A = Buffer.from(String(a)), B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}
function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); }
  return out;
}

async function main() {
  const cfg = loadConfig();
  const problems = configProblems(cfg);
  if (problems.length) { problems.forEach(p => console.error('[config] ' + p)); process.exit(1); }
  const store = await createStore(cfg);
  const saved = await Keys.loadSavedKey(store, cfg);
  if (saved) Object.assign(cfg.claude, { enabled: true, apiKey: saved.key, keySource: 'website', keyEnding: saved.ending });
  else if (cfg.claude.enabled) Object.assign(cfg.claude, { keySource: 'settings file', keyEnding: (process.env.ANTHROPIC_API_KEY || '').slice(-4) });
  const whatsapp = createWhatsApp(cfg);
  const telegram = createTelegram(cfg);
  const claude = createClaude(cfg);
  const agent = cfg.claude.agentOff ? null : createAgent({ store, claude, cfg });
  const version = appVersion();
  const bot = createBot({ store, claude, agent, version });
  const app = createApp({ cfg, store, whatsapp, telegram, claude, bot, agent });
  const scheduler = createScheduler({ store, whatsapp, telegram, cfg });
  const poller = createTelegramPoller({ telegram, store, bot });
  const server = app.listen(cfg.port, cfg.host, () => {
    console.log(`[start] Hospital Tower ${version} on ${cfg.host}:${cfg.port} · storage ${store.kind} · WhatsApp ${whatsapp.configured ? 'on' : 'off'} · Telegram ${telegram.configured ? (telegram.ownerSet ? 'on' : 'on, no owner yet') : 'off'} · Claude ${claude ? 'on (' + claude.model + (agent ? ', AI agent on' : '') + ', key from ' + cfg.claude.keySource + ')' : 'off'} · time zone ${cfg.timeZone}`);
    scheduler.start();
    poller.start();
  });
  const stop = () => { scheduler.stop(); poller.stop(); server.close(() => store.close().finally(() => process.exit(0))); setTimeout(() => process.exit(0), 8000).unref(); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}

if (require.main === module) main().catch(e => { console.error('[start] failed:', e.message); process.exit(1); });

module.exports = { createApp, safeEqual, parseCookies };
