'use strict';
/* WhatsApp Business Cloud API: webhook signature check, reading incoming messages, sending replies. */
const crypto = require('crypto');

function createWhatsApp(cfg, { fetchImpl = globalThis.fetch, log = console } = {}) {
  const w = cfg.whatsapp;
  const configured = !!(w.token && w.phoneNumberId && w.appSecret && w.verifyToken && w.owner);

  /* Meta signs each webhook body with the app secret: X-Hub-Signature-256: sha256=<hex>. */
  function verifySignature(rawBody, header) {
    if (!w.appSecret || !header || !Buffer.isBuffer(rawBody)) return false;
    const m = /^sha256=([0-9a-f]{64})$/i.exec(String(header));
    if (!m) return false;
    const expected = crypto.createHmac('sha256', w.appSecret).update(rawBody).digest();
    const given = Buffer.from(m[1], 'hex');
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  }

  /* Pulls text messages out of a webhook payload. Status updates (sent/read receipts) are ignored. */
  function extractMessages(body) {
    const out = [];
    for (const entry of (body && body.entry) || []) {
      for (const change of entry.changes || []) {
        const value = change.value || {};
        if (value.metadata && value.metadata.phone_number_id && String(value.metadata.phone_number_id) !== String(w.phoneNumberId)) continue;
        for (const m of value.messages || []) {
          out.push({ id: String(m.id || ''), from: String(m.from || '').replace(/\D/g, ''), type: m.type,
            text: m.type === 'text' && m.text ? String(m.text.body || '') : m.type === 'button' && m.button ? String(m.button.text || '') : '' });
        }
      }
    }
    return out;
  }

  async function post(payload) {
    if (!configured) throw Object.assign(new Error('WhatsApp is not set up.'), { code: 'not_configured' });
    const url = `https://graph.facebook.com/${w.graphVersion}/${encodeURIComponent(w.phoneNumberId)}/messages`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${w.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ messaging_product: 'whatsapp', recipient_type: 'individual' }, payload)),
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch (e) { /* keep text */ }
    if (!res.ok) {
      const err = json && json.error ? json.error : {};
      // Never log the token; Graph errors carry a code and a message only.
      const e = new Error(`WhatsApp send failed (${res.status}${err.code ? ', code ' + err.code : ''}): ${err.message || text.slice(0, 200)}`);
      e.status = res.status; e.graphCode = err.code;
      throw e;
    }
    return json;
  }

  const sendText = (to, body) => post({ to, type: 'text', text: { preview_url: false, body: String(body).slice(0, 4000) } });

  /* Messages the business starts (like the daily reminder) need an approved template
     unless the person wrote to the number in the last 24 hours. */
  async function sendReminder(to, body) {
    if (w.reminderTemplate) {
      const param = String(body).replace(/\s*\n+\s*/g, ' · ').replace(/\s{4,}/g, ' ').slice(0, 1000);
      return post({ to, type: 'template', template: { name: w.reminderTemplate, language: { code: w.reminderTemplateLang },
        components: [{ type: 'body', parameters: [{ type: 'text', text: param }] }] } });
    }
    return sendText(to, body);
  }

  const mask = n => (n ? '…' + String(n).slice(-4) : '');
  if (!configured) log.info && log.info('[whatsapp] not configured; the bot and reminders are off.');
  return { configured, owner: w.owner, ownerMasked: mask(w.owner), verifyToken: w.verifyToken, verifySignature, extractMessages, sendText, sendReminder, mask };
}

module.exports = { createWhatsApp };
