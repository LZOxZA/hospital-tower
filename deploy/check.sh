#!/usr/bin/env bash
# Hospital Tower check-up. Run as root on the Droplet:
#   bash /opt/hospital-tower/deploy/check.sh
# Tests every part (code version, settings, app, database, website, Telegram, Claude) and says what to fix.
# It never prints passwords, tokens or keys.
set -uo pipefail
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${HT_ENV_FILE:-/etc/hospital-tower.env}"
SERVICE=hospital-tower
PROBLEMS=()
ok()   { printf '  \033[32m✔\033[0m %s\n' "$*"; }
bad()  { printf '  \033[31m✘\033[0m %s\n' "$1"; PROBLEMS+=("$1|$2"); }
info() { printf '  · %s\n' "$*"; }
head1() { printf '\n\033[1;36m%s\033[0m\n' "$*"; }
val() { grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2-; }

[ "$(id -u)" -eq 0 ] || { echo "Run this as root (or put sudo in front)."; exit 1; }

head1 "1. Code"
if git -C "$APP_DIR" rev-parse HEAD >/dev/null 2>&1; then
  LOCAL="$(git -C "$APP_DIR" rev-parse --short HEAD)"
  if git -C "$APP_DIR" fetch -q origin 2>/dev/null; then
    REMOTE="$(git -C "$APP_DIR" rev-parse --short origin/main 2>/dev/null || echo '?')"
    if [ "$LOCAL" = "$REMOTE" ]; then ok "Up to date with GitHub ($LOCAL)"
    else bad "Old version $LOCAL; GitHub has $REMOTE" "Run: bash $APP_DIR/deploy/update.sh"; fi
  else
    bad "Could not reach the GitHub repository (it may be private)" "Make the repository public on GitHub (Settings → Danger Zone → Change visibility), then run update.sh"
  fi
else bad "$APP_DIR is not a git folder" "Clone again: git clone https://github.com/LZOxZA/hospital-tower.git /opt/hospital-tower"; fi
info "Node $(node --version 2>/dev/null || echo 'missing')"

head1 "2. Settings ($ENV_FILE)"
if [ ! -f "$ENV_FILE" ]; then
  bad "Settings file is missing" "Run: bash $APP_DIR/deploy/droplet-setup.sh"
else
  PW="$(val APP_PASSWORD)"; [ "${#PW}" -ge 10 ] && ok "APP_PASSWORD is set" || bad "APP_PASSWORD is missing or shorter than 10 characters" "nano $ENV_FILE, set APP_PASSWORD, then: systemctl restart $SERVICE"
  [ -n "$(val DATABASE_URL)" ] && ok "DATABASE_URL is set" || bad "DATABASE_URL is missing" "Run: bash $APP_DIR/deploy/droplet-setup.sh"
  TZV="$(val TZ)"; if [ -f "/usr/share/zoneinfo/${TZV:-x}" ]; then ok "Time zone: $TZV (server time now: $(TZ="$TZV" date '+%a %d %b %H:%M'))"; else bad "TZ \"$TZV\" is not a time zone" "nano $ENV_FILE and set TZ, e.g. TZ=Asia/Dubai"; fi
  KEY="$(val ANTHROPIC_API_KEY)"
  case "$KEY" in sk-ant-*) ok "ANTHROPIC_API_KEY is set (AI agent and lab reader)";; '') if journalctl -u "$SERVICE" -n 400 --no-pager -o cat 2>/dev/null | grep '\[start\]' | tail -1 | grep -q 'key from website'; then ok "Claude key added on the website (AI agent and lab reader on)"
       else bad "No Claude key: no AI agent, no lab reader" "Add it on the website (4th floor → Claude AI card), or run: bash $APP_DIR/deploy/claude-setup.sh"; fi;; *) bad "ANTHROPIC_API_KEY does not start with sk-ant-" "Copy the key again from console.anthropic.com";; esac
  [ "$(val AGENT)" = "off" ] && bad "AGENT=off turns the AI agent off" "Remove the AGENT=off line, then: systemctl restart $SERVICE"
  TG="$(val TELEGRAM_BOT_TOKEN)"; TGO="$(val TELEGRAM_OWNER_ID)"
  if [ -z "$TG" ]; then bad "TELEGRAM_BOT_TOKEN is empty: Telegram is off" "Run: bash $APP_DIR/deploy/telegram-setup.sh"
  elif [[ "$TG" =~ ^[0-9]{5,}:[A-Za-z0-9_-]{30,}$ ]]; then ok "TELEGRAM_BOT_TOKEN looks right"
  else bad "TELEGRAM_BOT_TOKEN has the wrong shape (extra spaces or quotes?)" "Run: bash $APP_DIR/deploy/telegram-setup.sh"; fi
  if [ -n "$TG" ]; then [ -n "$TGO" ] && ok "TELEGRAM_OWNER_ID is set (…${TGO: -4})" || bad "TELEGRAM_OWNER_ID is empty: the bot only replies with your ID" "Run: bash $APP_DIR/deploy/telegram-setup.sh"; fi
fi

head1 "3. Services"
for s in postgresql caddy "$SERVICE"; do
  if systemctl is-active --quiet "$s" 2>/dev/null; then ok "$s is running"
  else bad "$s is not running" "Run: systemctl restart $s   then run this check again"; fi
done
if curl -fsS --max-time 3 http://127.0.0.1:8080/healthz >/dev/null 2>&1; then ok "The app answers on the server (database OK)"
else bad "The app does not answer on the server" "See the log lines at the end of this report"; fi
DOMAIN="$(val SITE_DOMAIN)"
if [ -n "$DOMAIN" ]; then
  CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$DOMAIN/healthz" 2>/dev/null)"
  [ "$CODE" = "200" ] && ok "Website works: https://$DOMAIN" || bad "https://$DOMAIN does not answer (HTTP $CODE)" "Check: journalctl -u caddy -n 30 (the HTTPS certificate can take a few minutes the first time)"
fi

head1 "4. Telegram"
if [ -n "${TG:-}" ]; then
  ME="$(curl -sS --max-time 10 "https://api.telegram.org/bot${TG}/getMe" 2>/dev/null)"
  BOT="$(printf '%s' "$ME" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const j=JSON.parse(s);if(j.ok)process.stdout.write(j.result.username)}catch(e){}})")"
  if [ -n "$BOT" ]; then ok "Telegram accepts the token: @$BOT"
    WH="$(curl -sS --max-time 10 "https://api.telegram.org/bot${TG}/getWebhookInfo" 2>/dev/null | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const r=JSON.parse(s).result;process.stdout.write((r.url?'webhook:'+r.url:'none')+'|'+(r.pending_update_count||0)+'|'+(r.last_error_message||''))}catch(e){process.stdout.write('?')}})")"
    case "$WH" in none*) ok "No webhook in the way (the app fetches messages itself)";; webhook:*) bad "A webhook is set on the bot, which blocks the app" "Run: systemctl restart $SERVICE (the app removes it at start)";; esac
    PENDING="$(printf '%s' "$WH" | cut -d'|' -f2)"; [ "${PENDING:-0}" -gt 0 ] && info "$PENDING message(s) waiting to be read by the app"
  elif [ -z "$ME" ]; then bad "Could not reach Telegram from the server" "Check the Droplet's internet connection"
  else bad "Telegram refused the token" "Run: bash $APP_DIR/deploy/telegram-setup.sh and paste the token from @BotFather again"; fi
else info "Telegram not set up"; fi

head1 "5. Claude"
if [ -n "${KEY:-}" ]; then
  CODE="$(curl -s -o /tmp/ht-claude-check.json -w '%{http_code}' --max-time 15 https://api.anthropic.com/v1/models/claude-opus-5-5 -H "x-api-key: $KEY" -H 'anthropic-version: 2023-06-01' 2>/dev/null)"
  case "$CODE" in
    200) ok "Claude accepts the key and the model is available";;
    401) bad "Claude refused the API key" "Create a new key at console.anthropic.com and put it in $ENV_FILE";;
    403) bad "The key has no access (permission denied)" "Check the key's workspace at console.anthropic.com";;
    404) bad "The model claude-opus-5-5 is not available to this key" "Add CLAUDE_MODEL=<a model your account has> to $ENV_FILE";;
    000) bad "Could not reach api.anthropic.com from the server" "Check the Droplet's internet connection";;
    *) bad "Claude answered HTTP $CODE" "See /tmp/ht-claude-check.json";;
  esac
  rm -f /tmp/ht-claude-check.json
  info "Billing problems (no credit) only show when a message is sent; see the log lines below."
else info "Claude not set up"; fi

head1 "6. Recent app log (newest last)"
journalctl -u "$SERVICE" -n 25 --no-pager -o cat 2>/dev/null | sed 's/^/  | /' || info "No log found"

head1 "Result"
if [ "${#PROBLEMS[@]}" -eq 0 ]; then
  echo "  Everything looks right. Send your bot: /balance"
else
  echo "  ${#PROBLEMS[@]} problem(s) to fix, in this order:"
  n=1; for p in "${PROBLEMS[@]}"; do printf '  %d. %s\n     Fix: %s\n' "$n" "${p%%|*}" "${p#*|}"; n=$((n+1)); done
fi
