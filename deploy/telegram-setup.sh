#!/usr/bin/env bash
# Connect Hospital Tower to your Telegram bot. Run as root on the Droplet, after droplet-setup.sh:
#   bash /opt/hospital-tower/deploy/telegram-setup.sh
# It checks your bot token, finds your Telegram ID from a message you send the bot,
# saves both in /etc/hospital-tower.env and restarts the app.
set -euo pipefail
ENV_FILE="${HT_ENV_FILE:-/etc/hospital-tower.env}"
SERVICE=hospital-tower

say()  { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mStopped: %s\033[0m\n' "$*" >&2; exit 1; }
ask()  { local reply=''; read -r -p "$1" reply </dev/tty || true; printf '%s' "$reply"; }
ask_secret() { local reply=''; read -r -s -p "$1" reply </dev/tty || true; echo >/dev/tty; printf '%s' "$reply"; }
json() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);const f=$1;const v=f(j);if(v!=null)process.stdout.write(String(v))})"; }

[ "$(id -u)" -eq 0 ] || fail "run this as root (or put sudo in front)."
[ -f "$ENV_FILE" ] || fail "$ENV_FILE is missing. Run droplet-setup.sh first."
command -v node >/dev/null || fail "Node.js is missing. Run droplet-setup.sh first."

set_var() { # set_var KEY VALUE: replace the line, or add it
  if grep -qE "^$1=" "$ENV_FILE"; then sed -i "s|^$1=.*|$1=$2|" "$ENV_FILE"; else printf '%s=%s\n' "$1" "$2" >> "$ENV_FILE"; fi
}

say "Step 1 of 3: your bot token"
echo "In Telegram, open @BotFather, send /newbot, and copy the token it gives you."
TOKEN="${HT_TELEGRAM_TOKEN-$(ask_secret "Paste the bot token here (it stays hidden): ")}"
TOKEN="$(printf '%s' "$TOKEN" | tr -d '[:space:]')"
[[ "$TOKEN" =~ ^[0-9]{5,}:[A-Za-z0-9_-]{30,}$ ]] || fail "that doesn't look like a bot token (numbers, a colon, then a long code)."
ME="$(curl -sS --max-time 15 "https://api.telegram.org/bot${TOKEN}/getMe")" || fail "could not reach Telegram. Check the Droplet's internet connection."
BOT="$(printf '%s' "$ME" | json 'j => j.ok ? j.result.username : null')"
[ -n "$BOT" ] || fail "Telegram refused that token. Copy it again from @BotFather."
echo "Bot found: @$BOT"

say "Step 2 of 3: find your Telegram account"
systemctl stop "$SERVICE" 2>/dev/null || true   # so the app doesn't read your message first
curl -sS --max-time 15 "https://api.telegram.org/bot${TOKEN}/deleteWebhook" >/dev/null || true
echo "Open Telegram, search for @$BOT, press START (or send it: hi)."
ask "When you have done that, press Enter here... " >/dev/null
UPD="$(curl -sS --max-time 15 "https://api.telegram.org/bot${TOKEN}/getUpdates?allowed_updates=%5B%22message%22%5D")"
FOUND="$(printf '%s' "$UPD" | json 'j => { const m = (j.result || []).map(u => u.message).filter(m => m && m.chat && m.chat.type === "private" && m.from).pop(); return m ? m.from.id + "\t" + (m.from.first_name || "") + (m.from.username ? " (@" + m.from.username + ")" : "") : null; }')"
if [ -z "$FOUND" ]; then systemctl start "$SERVICE" 2>/dev/null || true; fail "no message reached @$BOT yet. Send it a message and run this script again."; fi
OWNER_ID="${FOUND%%$'\t'*}"; OWNER_NAME="${FOUND#*$'\t'}"
ANSWER="$(ask "Found: $OWNER_NAME, Telegram ID $OWNER_ID. Is that you? [Y/n] ")"
case "$ANSWER" in n|N|no|NO) systemctl start "$SERVICE" 2>/dev/null || true; fail "send your bot a message from your own account and run this again.";; esac

say "Step 3 of 3: saving and restarting"
set_var TELEGRAM_BOT_TOKEN "$TOKEN"
set_var TELEGRAM_OWNER_ID "$OWNER_ID"
systemctl restart "$SERVICE"
for _ in $(seq 1 20); do
  if curl -fsS --max-time 2 http://127.0.0.1:8080/healthz >/dev/null 2>&1; then
    say "Done"
    echo "Telegram is connected. Your bot @$BOT should answer your first message in a few seconds."
    echo "Try sending it: /balance   or   Sick leave today"
    exit 0
  fi
  sleep 1
done
echo "The app did not come back. Last log lines:"
journalctl -u "$SERVICE" -n 25 --no-pager || true
exit 1
