# Hospital Tower

A 3D five-floor hospital with a leave office, manager reminders and a WhatsApp desk. It runs on DigitalOcean App Platform with a Postgres database.

| Floor | Department | What it does |
|---|---|---|
| G | Emergency & Reception | Visitor help desk, emergency triage scale |
| 1 | Laboratory | Claude reads lab reports, microbiology in detail |
| 2 | Staff Games Lounge | Break-time game |
| 3 | Administration | Sick leave (15/year), annual leave (you set it), casual leave (4/year), permissions (4/month) |
| 4 | Manager’s Office | Reminders, submitting papers, WhatsApp updates |

## How WhatsApp works

You text the hospital's WhatsApp Business number in your own words, in English or Arabic:

- `Sick leave today and tomorrow`
- `Permission 3 Dec 9 to 11am`
- `اجازة عارضة بكرة`

The bot saves it as a draft and replies with what is left. Commands: `BALANCE`, `SUBMIT`, `UNDO`, `HELP`. Every day at `REMINDER_TIME`, the Manager's Office sends you a reminder (today's permission, drafts to submit, missing medical certificates). Only `OWNER_WHATSAPP` can use the bot. Messages from any other number are ignored.

## Telegram: everything from one chat

Make a bot with **@BotFather** in Telegram (send `/newbot`). Then, on the Droplet, run:

```bash
bash /opt/hospital-tower/deploy/telegram-setup.sh
```

The script checks the token, asks you to press **Start** in your bot, and saves your Telegram ID so only you can use the bot. The app fetches new messages from Telegram itself, so you don't need a webhook. In the chat you can:

- send leave in your own words ("Sick leave today", "Permission tomorrow 9 to 11am", "اجازة عارضة بكرة"), which is saved as a draft
- `/balance`: what is left, and reminders · `/papers`: your latest papers · `/submit`: submit drafts · `/undo`
- `/certificate`: mark your sick leave certificate as handed in
- `/annual 35`: days added to annual leave every 1 January · `/annualleft 17`: days left today. Unused annual leave then carries over: each new year adds 35 to what is left
- `/lab` followed by the report text, or a **photo of the report**, to get an explanation (needs `ANTHROPIC_API_KEY`)
- receive the Manager's daily reminder at `REMINDER_TIME`

Settings: `TELEGRAM_BOT_TOKEN` and `TELEGRAM_OWNER_ID`. If the owner ID is empty, the bot replies to any message with that sender's ID and does nothing else.

## The AI agent and reminders

**Adding your Claude API key.** The simplest way is the website: 4th floor → **Claude AI** card → paste the key → **Save key**. The app checks it with Claude, stores it encrypted in the database (the encryption key comes from `APP_PASSWORD`, which lives only in the settings file), and restarts for a few seconds to use it. The key is never shown again, and **Remove key** takes it out. You can also run `bash /opt/hospital-tower/deploy/claude-setup.sh` on the Droplet, or put `ANTHROPIC_API_KEY` in the settings file. A key added on the website takes priority. If you change `APP_PASSWORD`, add the key on the website again.

With `ANTHROPIC_API_KEY` set, every chat message on Telegram or WhatsApp goes to an AI agent (Claude, `claude-opus-5-5`). It runs on your server and uses tools on your database:

| Tool | What it does |
|---|---|
| `save_leave` | saves a leave or permission as a draft, or submits it if you ask |
| `get_status` | balances, drafts, the manager's reminders, upcoming reminders |
| `list_papers`, `change_paper`, `submit_all_drafts` | look up, submit, approve, record a certificate, delete |
| `set_annual_leave` | days added each year, days left today |
| `add_reminder`, `list_reminders`, `change_reminder` | reminders about anything, once or repeating (daily, work days, weekly, monthly, yearly) |

So you can write naturally: *"sick tomorrow, and remind me Thursday morning to hand in the certificate"*, *"remind me to pay rent on the 1st of every month"*, *"what's left of my casual leave?"*, *"cancel the gym reminder"*. Exact commands (`/balance`, `/papers`, `/reminders`, `/submit`, `/undo`) answer at once without the AI. If Claude can't be reached, a built-in reader still handles leave and "remind me …" messages.

Reminders are sent at their time to every connected chat app, and repeating ones move to their next time. The daily manager reminder also lists what is still to come that day. You can see, add and remove reminders on the 4th floor of the website.

**Seeing how it understood you and how it thought.** Claude thinks before every answer (adaptive thinking), and the app asks for a readable summary of that thinking. Send `THINKING ON` (or `/thinking on`) to see, before each answer:
- 📝 *What I understood*: your message restated with the exact dates and times it worked out, so you can spot a misunderstanding at once
- 💭 *How I thought about it*: a summary of its reasoning
- ✅ *What I did*: the changes actually made, built from the tool results rather than written by Claude

`THINKING OFF` hides them again. `/think` followed by a question gives one careful answer at a higher effort (`THINK_EFFORT`, default `high`) with all three sections. Lab reports also use the higher effort. With an Arabic message the section titles are in Arabic.

The agent remembers the last 8 exchanges for context. `AGENT_EFFORT` (`low`, `medium`, `high`) trades speed for care, and `AGENT=off` turns the agent off. Each message the agent handles is a paid call to the Claude API.

## Run it on your computer

```bash
npm install
cp .env.example .env   # then edit it
npm run dev            # reads .env · http://localhost:8080
npm test
```

Without `DATABASE_URL`, papers are kept in `data/store.json`.

## Put it on DigitalOcean

1. **GitHub.** Push this folder to a GitHub repository.
2. **App.** In DigitalOcean, go to Apps → Create App → GitHub, and allow DigitalOcean to read the repository. Edit `.do/app.yaml` (your GitHub user, the region and `TZ`), then create the app from that spec. You can also run `doctl apps create --spec .do/app.yaml`. The spec creates the web service and a small Postgres database.
3. **Secrets.** In the app's Settings → Environment Variables, set:
   - `APP_PASSWORD`: at least 10 characters. The app won't start without it.
   - `ANTHROPIC_API_KEY`: from console.anthropic.com. It turns on the lab reader and the Claude message reader. Without it, a built-in reader handles common phrasings.
4. **WhatsApp (Meta).** At developers.facebook.com, create an app of type Business and add the WhatsApp product.
   - Phone number ID: shown under WhatsApp → API Setup. Set it as `WHATSAPP_PHONE_NUMBER_ID`.
   - Token: create a System User in Meta Business settings, give it the app, and generate a permanent token with `whatsapp_business_messaging`. Set it as `WHATSAPP_TOKEN`. Don't use the 24-hour test token.
   - App secret: App settings → Basic. Set it as `WHATSAPP_APP_SECRET`.
   - Verify token: any long random text you choose. Set it as `WHATSAPP_VERIFY_TOKEN`.
   - Your own number with country code: set it as `OWNER_WHATSAPP`.
   - Webhook: under WhatsApp → Configuration, set the callback URL to `https://<your-app>.ondigitalocean.app/webhook/whatsapp`, enter the same verify token, and subscribe to the `messages` field.
5. **Daily reminder outside the 24-hour window.** WhatsApp lets a business start a conversation only with an approved template. Create a Utility template, for example `leave_reminder` with the body `Hospital Tower reminder: {{1}}`. Once it's approved, set `WHATSAPP_REMINDER_TEMPLATE=leave_reminder`. Without a template, the reminder is delivered only if you messaged the number in the last 24 hours.

Keep `instance_count` at 1. The reminder runs inside the web service, and the date of the last reminder is stored, so restarts don't send it twice.

## Settings

| Variable | Meaning |
|---|---|
| `APP_PASSWORD` | Password for the web page (required in production) |
| `DATABASE_URL`, `DATABASE_CA_CERT` | Filled in by App Platform from the attached database |
| `TZ` | Your time zone, e.g. `Asia/Dubai`. Decides "today" and the reminder time |
| `REMINDER_TIME` | `HH:MM`, default `16:00` |
| `REMINDER_DAYS` | Days to remind, `0` = Sunday … `6` = Saturday |
| `REMINDERS` | `off` turns the daily reminder off |
| `ANTHROPIC_API_KEY` | Turns on Claude (`claude-opus-5-5`; change with `CLAUDE_MODEL`) |
| `WHATSAPP_*`, `OWNER_WHATSAPP` | See step 4 |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_OWNER_ID` | Telegram bot (see above) |
| `AGENT_EFFORT`, `AGENT` | The AI agent: `low` / `medium` (default) / `high`; `off` turns it off |
| `THINK_EFFORT` | `/think` and lab reports: `high` (default), `xhigh` or `max` |

## Notes

- The page and API need the password. Sessions last 30 days, in an HttpOnly, SameSite=Strict cookie.
- WhatsApp webhooks are checked against Meta's `X-Hub-Signature-256` signature. Repeated deliveries are ignored.
- Claude requests use server-side refusal fallbacks (`fallbacks: "default"`). If Claude can't read a message, the built-in reader is used.
- The lab reader explains results for understanding only. It does not diagnose or prescribe.

## Put it on a DigitalOcean Droplet (alternative to App Platform)

1. Create a Droplet: Ubuntu 24.04 (LTS) x64, Basic, Regular, 1 GB RAM.
2. Open it with **Access → Launch Droplet Console** and run:
   ```bash
   git clone https://github.com/LZOxZA/hospital-tower.git /opt/hospital-tower
   bash /opt/hospital-tower/deploy/droplet-setup.sh
   ```
3. Answer the four questions (web address, time zone, password, Claude key). The script installs Node.js 22, PostgreSQL, Caddy (automatic HTTPS) and a firewall, and runs the app as the `hospital-tower` service.

Settings live in `/etc/hospital-tower.env`. After you edit them, run `systemctl restart hospital-tower`. To update the app, run `bash /opt/hospital-tower/deploy/update.sh`. To see the logs, run `journalctl -u hospital-tower -f`.
