'use strict';
/* All settings come from environment variables (set them in DigitalOcean App Platform). */

const digits = v => String(v || '').replace(/\D/g, '');

function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const reminderDays = String(env.REMINDER_DAYS || '0,1,2,3,4,5,6')
    .split(',').map(s => Number(s.trim())).filter(n => Number.isInteger(n) && n >= 0 && n <= 6);
  const cfg = {
    production,
    port: Number(env.PORT) || 8080,
    host: env.HOST || '0.0.0.0', // 127.0.0.1 on a Droplet, where Caddy sits in front

    timeZone: env.TZ || 'UTC',
    appPassword: env.APP_PASSWORD || '',
    allowNoPassword: env.ALLOW_NO_PASSWORD === '1',
    sessionSecret: env.SESSION_SECRET || '',
    databaseUrl: env.DATABASE_URL || '',
    databaseCaCert: env.DATABASE_CA_CERT || env.CA_CERT || '',
    dataFile: env.DATA_FILE || 'data/store.json',
    whatsapp: {
      token: env.WHATSAPP_TOKEN || '',
      phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID || '',
      appSecret: env.WHATSAPP_APP_SECRET || '',
      verifyToken: env.WHATSAPP_VERIFY_TOKEN || '',
      owner: digits(env.OWNER_WHATSAPP),
      graphVersion: env.WHATSAPP_GRAPH_VERSION || 'v23.0',
      reminderTemplate: env.WHATSAPP_REMINDER_TEMPLATE || '',
      reminderTemplateLang: env.WHATSAPP_REMINDER_TEMPLATE_LANG || 'en',
    },
    telegram: {
      token: (env.TELEGRAM_BOT_TOKEN || '').trim(),
      ownerId: digits(env.TELEGRAM_OWNER_ID),
    },
    claude: {
      enabled: !!env.ANTHROPIC_API_KEY,
      model: env.CLAUDE_MODEL || 'claude-opus-5-5',
      // How hard the chat agent thinks: low is quickest, medium is the default, high is most careful.
      agentEffort: ['low', 'medium', 'high'].includes(env.AGENT_EFFORT) ? env.AGENT_EFFORT : 'medium',
      // /think and lab reports: think harder. high, xhigh or max (max is slowest and costs most).
      thinkEffort: ['medium', 'high', 'xhigh', 'max'].includes(env.THINK_EFFORT) ? env.THINK_EFFORT : 'high',
      agentOff: env.AGENT === 'off',
    },
    reminder: {
      time: /^\d{2}:\d{2}$/.test(env.REMINDER_TIME || '') ? env.REMINDER_TIME : '16:00',
      days: reminderDays.length ? reminderDays : [0, 1, 2, 3, 4, 5, 6],
      enabled: env.REMINDERS !== 'off',
    },
  };
  return cfg;
}

/* Problems that must stop the app from starting in production. */
function configProblems(cfg) {
  const p = [];
  // Fail closed: never serve the papers without a password, unless explicitly allowed for local development.
  if (cfg.appPassword.length < 10 && !(cfg.allowNoPassword && !cfg.production)) p.push('APP_PASSWORD must be set to at least 10 characters.');
  if (cfg.production && !cfg.databaseUrl) p.push('DATABASE_URL must be set; files on App Platform are wiped on every deploy.');
  const w = cfg.whatsapp;
  const anyWa = w.token || w.phoneNumberId || w.appSecret || w.verifyToken || w.owner;
  if (anyWa) {
    for (const [k, v] of [['WHATSAPP_TOKEN', w.token], ['WHATSAPP_PHONE_NUMBER_ID', w.phoneNumberId], ['WHATSAPP_APP_SECRET', w.appSecret], ['WHATSAPP_VERIFY_TOKEN', w.verifyToken], ['OWNER_WHATSAPP', w.owner]]) {
      if (!v) p.push(`${k} is missing; set all five WhatsApp variables or none of them.`);
    }
    if (w.owner && w.owner.length < 8) p.push('OWNER_WHATSAPP must be the full number with country code.');
  }
  if (cfg.telegram.token && !/^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(cfg.telegram.token)) p.push('TELEGRAM_BOT_TOKEN does not look like a token from @BotFather (numbers, a colon, then a long code).');
  return p;
}

module.exports = { loadConfig, configProblems, digits };
