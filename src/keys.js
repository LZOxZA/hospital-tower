'use strict';
/* The Claude API key added on the website: checked with Claude, stored encrypted in the database,
   and loaded at start-up. It takes precedence over ANTHROPIC_API_KEY in the settings file. */
const crypto = require('crypto');
const Anthropic = require('@anthropic-ai/sdk');

const SETTING = 'anthropicKey';
const KEY_SHAPE = /^sk-ant-[A-Za-z0-9_-]{20,}$/;

// The encryption key comes from the app's secret, which lives in the settings file, not in the database.
const secretFor = cfg => crypto.createHash('sha256').update('hospital-tower-key-encryption:' + (cfg.sessionSecret || cfg.appPassword)).digest();

function seal(cfg, text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', secretFor(cfg), iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return { v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64'), ending: text.slice(-4), savedAt: new Date().toISOString() };
}

function open(cfg, box) {
  const d = crypto.createDecipheriv('aes-256-gcm', secretFor(cfg), Buffer.from(box.iv, 'base64'));
  d.setAuthTag(Buffer.from(box.tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]).toString('utf8');
}

async function loadSavedKey(store, cfg, log = console) {
  const box = await store.getSetting(SETTING, null);
  if (!box || !box.data) return null;
  try { return { key: open(cfg, box), ending: box.ending, savedAt: box.savedAt }; }
  catch (e) { log.warn('[claude] the key saved on the website cannot be read (was APP_PASSWORD changed?). Add it again on the website.'); return null; }
}

/* Asks Claude whether the key works and the model is available. Resolves, or rejects with { status, message }. */
async function checkKey(key, model) {
  const client = new Anthropic({ apiKey: key, maxRetries: 1, timeout: 20000 });
  try { await client.models.retrieve(model); }
  catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw { status: 400, message: 'Claude refused this key. Copy it again from console.anthropic.com → API Keys.' };
    if (e instanceof Anthropic.PermissionDeniedError) throw { status: 400, message: 'This key is not allowed to use Claude. Check its workspace at console.anthropic.com.' };
    if (e instanceof Anthropic.NotFoundError) throw { status: 400, message: `This key works, but the model ${model} is not available to it.` };
    if (e instanceof Anthropic.RateLimitError) throw { status: 429, message: 'Claude is busy. Try again in a minute.' };
    if (e instanceof Anthropic.APIConnectionError) throw { status: 502, message: 'Could not reach Claude from the server to check the key. Try again.' };
    throw { status: 502, message: 'Claude could not check the key right now. Try again.' };
  }
}

module.exports = { SETTING, KEY_SHAPE, seal, open, loadSavedKey, checkKey };
