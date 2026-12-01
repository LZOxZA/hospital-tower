'use strict';
/* Telegram bot: the same leave desk as WhatsApp, through a bot you make with @BotFather.
   The app asks Telegram for new messages itself (long polling), so no webhook or public URL is needed. */

const escapeHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/* Our messages use WhatsApp-style *bold*; Telegram gets the same as HTML. */
const toTelegramHtml = text => escapeHtml(text).replace(/\*([^*\n]+)\*/g, '<b>$1</b>');

function splitText(text, max = 3900) {
  const parts = []; let rest = String(text);
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max); if (cut < max / 2) cut = max;
    parts.push(rest.slice(0, cut)); rest = rest.slice(cut).replace(/^\n/, '');
  }
  parts.push(rest);
  return parts;
}

const MAX_IMAGE = 5 * 1024 * 1024;
const IMAGE_MIME = /^image\/(jpeg|png|webp|gif)$/;

const COMMANDS = [
  { command: 'balance', description: 'Your balances and reminders' },
  { command: 'papers', description: 'Your latest papers' },
  { command: 'submit', description: 'Submit every draft' },
  { command: 'undo', description: 'Remove the last draft you sent here' },
  { command: 'certificate', description: 'Mark your sick leave certificate as handed in' },
  { command: 'annualleft', description: 'Days of annual leave you have left today, e.g. /annualleft 17' },
  { command: 'lab', description: 'Explain a lab report (or just send a photo of it)' },
  { command: 'think', description: 'Think harder about a question and show the reasoning' },
  { command: 'thinking', description: 'THINKING ON / OFF: show what I understood and how I thought' },
  { command: 'help', description: 'What I understand' },
];

function createTelegram(cfg, { fetchImpl = globalThis.fetch, log = console } = {}) {
  const t = cfg.telegram;
  const configured = !!t.token;

  async function api(method, body, { timeoutMs = 15000 } = {}) {
    // The token is part of the URL: never log the URL.
    let res;
    try {
      res = await fetchImpl(`https://api.telegram.org/bot${t.token}/${method}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new Error(`could not reach Telegram for ${method} (${(e.cause && e.cause.code) || e.name || e.message}). Check the server's internet connection.`);
    }
    let json = null; try { json = await res.json(); } catch (e) { /* not JSON */ }
    if (!res.ok || !json || !json.ok) {
      const e = new Error(`Telegram ${method} failed (${res.status}): ${(json && json.description) || 'no details'}`);
      e.status = res.status; e.retryAfter = json && json.parameters && json.parameters.retry_after;
      throw e;
    }
    return json.result;
  }

  async function sendText(chatId, text) {
    if (!configured) throw Object.assign(new Error('Telegram is not set up.'), { code: 'not_configured' });
    for (const part of splitText(text)) {
      await api('sendMessage', { chat_id: chatId, text: toTelegramHtml(part), parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
    }
  }

  /* Downloads a photo the person sent, for the lab reader. */
  async function downloadImage(fileId, mediaType = 'image/jpeg') {
    const file = await api('getFile', { file_id: fileId });
    if (!file.file_path) throw new Error('Telegram did not give a file path.');
    if (file.file_size && file.file_size > MAX_IMAGE) throw Object.assign(new Error('too large'), { code: 'too_large' });
    const res = await fetchImpl(`https://api.telegram.org/file/bot${t.token}/${file.file_path}`, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`Telegram file download failed (${res.status}).`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_IMAGE) throw Object.assign(new Error('too large'), { code: 'too_large' });
    return { mediaType, data: buf.toString('base64') };
  }
  const typing = chatId => api('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});

  const mask = id => (id ? '…' + String(id).slice(-4) : '');
  if (!configured) log.info && log.info('[telegram] not configured; the Telegram bot is off.');
  return { configured, ownerId: t.ownerId, ownerSet: !!t.ownerId, ownerMasked: mask(t.ownerId), api, sendText, downloadImage, typing, mask };
}

/* Reads new messages in a loop and answers them with the bot. Run one instance of the app. */
function createTelegramPoller({ telegram, store, bot, log = console, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  let stopped = false, running = null;

  async function handleUpdate(u) {
    const msg = u.message;
    if (!msg || !msg.chat || msg.chat.type !== 'private' || !msg.from) return;
    const fromId = String(msg.from.id);
    if (!telegram.ownerSet) {
      await telegram.sendText(msg.chat.id, `Hello! Your Telegram ID is ${fromId}.\nTo make this bot yours, set TELEGRAM_OWNER_ID=${fromId} in the server settings and restart the app.`);
      log.info(`[telegram] told ${telegram.mask(fromId)} their ID; set TELEGRAM_OWNER_ID to claim the bot.`);
      return;
    }
    if (fromId !== telegram.ownerId) { log.warn(`[telegram] ignored a message from ${telegram.mask(fromId)}; only TELEGRAM_OWNER_ID can use the bot.`); return; }
    if (!(await store.markSeen(`tg:${u.update_id}`))) return;
    const chat = msg.chat.id;
    telegram.typing(chat);
    const photo = Array.isArray(msg.photo) && msg.photo.length
      ? msg.photo.slice().sort((a, b) => (b.file_size || 0) - (a.file_size || 0)).find(p => !p.file_size || p.file_size <= MAX_IMAGE) || msg.photo[0]
      : null;
    const imageDoc = msg.document && IMAGE_MIME.test(msg.document.mime_type || '') ? msg.document : null;
    let reply;
    if (photo || imageDoc) {
      await telegram.sendText(chat, 'Reading your lab report… this can take up to a minute.');
      try {
        const image = await telegram.downloadImage((photo || imageDoc).file_id, imageDoc ? imageDoc.mime_type : 'image/jpeg');
        telegram.typing(chat);
        reply = await bot.readLab({ image, text: msg.caption || '' });
      } catch (e) {
        reply = e.code === 'too_large' ? 'That photo is too large. Send one under 5 MB.' : 'I could not open that photo. Try sending it again.';
        if (e.code !== 'too_large') log.warn('[telegram] photo download failed:', e.message);
      }
    } else if (msg.document) {
      reply = 'I can read photos of lab reports (JPEG or PNG). For a PDF, send a screenshot, or paste the text after LAB.';
    } else {
      const text = typeof msg.text === 'string' ? msg.text : '';
      if (/^\/?(lab|تحليل|تحاليل)\b/i.test(text.trim()) && text.trim().length > 25) await telegram.sendText(chat, 'Reading your lab report… this can take up to a minute.');
      else if (/^(\/?think(@\S+)?|فكر|فكّر)\s+\S/i.test(text.trim())) await telegram.sendText(chat, '💭 Thinking it through… this can take a minute.');
      reply = await bot.handle(text, { source: 'telegram' });
    }
    await telegram.sendText(chat, reply);
  }

  async function pollOnce(offset) {
    const updates = await telegram.api('getUpdates', { offset, timeout: 50, allowed_updates: ['message'] }, { timeoutMs: 65000 });
    if (!Array.isArray(updates)) return offset;
    for (const u of updates) {
      offset = u.update_id + 1;
      try { await handleUpdate(u); } catch (e) { log.error('[telegram] could not handle a message:', e.message); }
      await store.setSetting('telegramOffset', offset);
    }
    return offset;
  }

  async function loop() {
    try { await telegram.api('deleteWebhook', { drop_pending_updates: false }); } catch (e) { log.warn('[telegram]', e.message); }
    try { await telegram.api('setMyCommands', { commands: COMMANDS }); } catch (e) { log.warn('[telegram]', e.message); }
    let offset = Number(await store.getSetting('telegramOffset', 0)) || 0;
    let backoff = 1000;
    log.info(`[telegram] listening for messages${telegram.ownerSet ? '' : ' (no owner yet: message the bot to get your ID)'}`);
    while (!stopped) {
      try { offset = await pollOnce(offset); backoff = 1000; }
      catch (e) {
        if (stopped) break;
        if (e.status === 401 || e.status === 404) { log.error('[telegram] the bot token was refused; check TELEGRAM_BOT_TOKEN. The Telegram bot is off.'); return; }
        log.warn('[telegram]', e.message);
        await sleep(e.retryAfter ? e.retryAfter * 1000 : e.status === 409 ? 10000 : backoff);
        backoff = Math.min(backoff * 2, 60000);
      }
    }
  }

  return {
    handleUpdate, pollOnce,
    start() { if (!running && telegram.configured) running = loop().catch(e => log.error('[telegram] stopped:', e.message)); return running; },
    stop() { stopped = true; },
  };
}

module.exports = { createTelegram, createTelegramPoller, toTelegramHtml, splitText, COMMANDS };
