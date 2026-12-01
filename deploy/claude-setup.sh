#!/usr/bin/env bash
# Add your Claude API key from the Droplet console (the website's 4th-floor "Claude AI" card does the same).
#   bash /opt/hospital-tower/deploy/claude-setup.sh
set -euo pipefail
ENV_FILE="${HT_ENV_FILE:-/etc/hospital-tower.env}"
SERVICE=hospital-tower
fail() { printf '\n\033[1;31mStopped: %s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || fail "run this as root (or put sudo in front)."
[ -f "$ENV_FILE" ] || fail "$ENV_FILE is missing. Run droplet-setup.sh first."
echo "Get a key at console.anthropic.com → API Keys → Create Key. It starts with sk-ant-"
KEY=''; read -r -s -p "Paste the key here (it stays hidden), then press Enter: " KEY </dev/tty || true; echo
KEY="$(printf '%s' "$KEY" | tr -d '[:space:]')"
[[ "$KEY" =~ ^sk-ant-[A-Za-z0-9_-]{20,}$ ]] || fail "that is not a Claude API key (it should start with sk-ant-)."
MODEL="$(grep -E '^CLAUDE_MODEL=' "$ENV_FILE" | cut -d= -f2-)"; MODEL="${MODEL:-claude-opus-5-5}"
CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "https://api.anthropic.com/v1/models/$MODEL" -H "x-api-key: $KEY" -H 'anthropic-version: 2023-06-01')"
case "$CODE" in
  200) echo "Claude accepts the key.";;
  401) fail "Claude refused this key. Copy it again from console.anthropic.com.";;
  404) fail "The key works, but the model $MODEL is not available to it.";;
  000) fail "could not reach Claude. Check the Droplet's internet connection.";;
  *) fail "Claude answered HTTP $CODE. Try again in a minute.";;
esac
if grep -qE '^ANTHROPIC_API_KEY=' "$ENV_FILE"; then sed -i "s|^ANTHROPIC_API_KEY=.*|ANTHROPIC_API_KEY=$KEY|" "$ENV_FILE"; else printf 'ANTHROPIC_API_KEY=%s\n' "$KEY" >> "$ENV_FILE"; fi
systemctl restart "$SERVICE"
sleep 3
echo "Saved and restarted. In Telegram, send /help: the last line should say \"AI agent on\"."
echo "(A key added on the website's Claude AI card takes priority over this one.)"
