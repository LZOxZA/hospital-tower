'use strict';
/* Claude reads WhatsApp messages into leave papers and explains lab reports.
   Turned on by setting ANTHROPIC_API_KEY. */
const Anthropic = require('@anthropic-ai/sdk');
const Core = require('../public/leave-core.js');

const LEAVE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['type', 'start', 'end', 'days', 'timeFrom', 'timeTo', 'note', 'certificate'],
  properties: {
    type: { type: 'string', enum: ['sick', 'annual', 'casual', 'permission', 'unknown'] },
    start: { type: 'string', description: 'YYYY-MM-DD' },
    end: { type: 'string', description: 'YYYY-MM-DD' },
    days: { type: 'number' },
    timeFrom: { type: 'string', description: 'HH:MM 24-hour, or empty' },
    timeTo: { type: 'string', description: 'HH:MM 24-hour, or empty' },
    note: { type: 'string' },
    certificate: { type: 'boolean' },
  },
};

const LAB_PROMPT = `You are the results reader in a hospital laboratory, helping a person understand their own lab report. Pay special attention to microbiology: cultures, Gram stains, colony counts and antibiotic sensitivity (S/I/R or MIC).

Write in plain, calm English for a non-specialist. Use these sections, each starting with a line "## " and the section name, and use "- " bullet lines inside them. Bold key words with **double asterisks**. Keep it under 350 words.
## What was tested
## Results outside the normal range
(For each: the value, the reference range if given, and what that commonly means. Say plainly if everything is in range.)
## Microbiology
(Only if there is a culture, Gram stain or sensitivity: the organism and what it usually causes, whether the count is usually considered significant for this sample type, which antibiotics it is sensitive (S), intermediate (I, works at increased exposure) or resistant (R) to, and resistance flags such as ESBL or MRSA. If there is no microbiology, write "- No microbiology in this report.")
## Questions to ask your doctor
## When to get help quickly
(Only general warning signs that relate to these results.)

Do not diagnose and do not tell them which antibiotic to take; the treating doctor decides. If the text is not a lab report, say so in one line.`;

class ClaudeUnavailable extends Error {}

function textOf(response) {
  if (response.stop_reason === 'refusal') throw new ClaudeUnavailable('Claude declined this request.');
  return response.content.filter(b => b.type === 'text').map(b => b.text).join('');
}

function createClaude(cfg, { client } = {}) {
  if (!cfg.claude.enabled && !client) return null;
  // A key added on the website (cfg.claude.apiKey) wins; otherwise the SDK reads ANTHROPIC_API_KEY.
  const anthropic = client || new Anthropic(cfg.claude.apiKey ? { apiKey: cfg.claude.apiKey } : undefined);
  const model = cfg.claude.model;
  // A declined request is re-run on Anthropic's recommended fallback model instead of failing.
  const base = { model, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };

  async function parseLeave(message, now = new Date()) {
    const prompt = `Today is ${Core.toISO(now)} (${now.toLocaleDateString('en-GB', { weekday: 'long' })}). An employee wrote this WhatsApp message about their own leave. It may be in English, Arabic or Gulf Arabic dialect.

Leave types: "sick" (sick leave), "annual" (annual leave or vacation), "casual" (casual or emergency leave), "permission" (a few hours away during a work day; إذن or استئذان). Use "unknown" if the message is not about one of these.

Fill every field: dates as YYYY-MM-DD; resolve today, tomorrow and weekday names against today's date, and if no year is given use the nearest matching date that is today or later. "days" is the number of leave days (half days allowed; 0 for a permission). Times are 24-hour HH:MM or an empty string. "note" is a short reason in the message's language, or an empty string. "certificate" is true only if they say a medical certificate was handed in.

Message:
<<<
${String(message).slice(0, 2000)}
>>>`;
    const response = await anthropic.beta.messages.create({
      ...base,
      max_tokens: 4000,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: LEAVE_SCHEMA } },
      messages: [{ role: 'user', content: prompt }],
    });
    return Core.normalizeParsed(JSON.parse(textOf(response)), now);
  }

  async function readLab({ text, image }) {
    const content = [];
    if (image) content.push({ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } });
    content.push({ type: 'text', text: LAB_PROMPT + (text ? `\n\nReport text:\n<<<\n${text}\n>>>` : '') + (image ? '\n\nThe attached image is a photo of the report.' : '') });
    const response = await anthropic.beta.messages.create({
      ...base,
      max_tokens: 16000,
      // Lab results matter: think harder than for chat.
      output_config: { effort: cfg.claude.thinkEffort || 'high' },
      messages: [{ role: 'user', content }],
    });
    return { text: textOf(response), truncated: response.stop_reason === 'max_tokens' };
  }

  /* One Messages API call with this app's model and refusal fallback, for the chat agent. */
  const create = params => anthropic.beta.messages.create({ ...base, ...params });

  return { model, parseLeave, readLab, create, LAB_PROMPT };
}

/* Map SDK errors to a short reason without leaking request details. */
function claudeErrorReason(e) {
  if (e instanceof ClaudeUnavailable) return { status: 422, message: e.message };
  if (e instanceof Anthropic.RateLimitError) return { status: 429, message: 'Claude is busy right now. Try again in a minute.' };
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return { status: 502, message: 'The Claude API key was refused. Check ANTHROPIC_API_KEY.' };
  if (e instanceof Anthropic.BadRequestError) return { status: 400, message: 'Claude could not take this input. Try a shorter report or a clearer photo.' };
  if (e instanceof Anthropic.APIError) return { status: 502, message: 'Claude could not answer right now. Try again.' };
  if (e instanceof SyntaxError) return { status: 502, message: 'Claude’s answer could not be read.' };
  return { status: 500, message: 'Something went wrong while asking Claude.' };
}

module.exports = { createClaude, claudeErrorReason, ClaudeUnavailable, LEAVE_SCHEMA };
