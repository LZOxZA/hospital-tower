#!/usr/bin/env bash
# Hospital Tower: one-time setup on a fresh DigitalOcean Droplet (Ubuntu 24.04). Run as root:
#   bash /opt/hospital-tower/deploy/droplet-setup.sh
# Installs Node.js 22, PostgreSQL, Caddy (automatic HTTPS) and a firewall, then runs the app as a service.
# Safe to run again: it keeps your settings in /etc/hospital-tower.env.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${HT_ENV_FILE:-/etc/hospital-tower.env}"
APP_USER=hospital
DB_NAME=hospital
DB_USER=hospital
SERVICE=hospital-tower

say()  { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mStopped: %s\033[0m\n' "$*" >&2; exit 1; }
ask()  { local reply=''; read -r -p "$1" reply </dev/tty || true; printf '%s' "$reply"; }
ask_secret() { local reply=''; read -r -s -p "$1" reply </dev/tty || true; echo >/dev/tty; printf '%s' "$reply"; }

[ "$(id -u)" -eq 0 ] || fail "run this as root (or put sudo in front)."
[ -f "$APP_DIR/server.js" ] || fail "run this script from inside the hospital-tower folder you cloned."

public_ip() {
  curl -fsS --max-time 3 http://169.254.169.254/metadata/v1/interfaces/public/0/ipv4/address 2>/dev/null \
    || hostname -I | awk '{print $1}'
}

install_packages() {
  say "Installing system packages (2-4 minutes)"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -y -q curl git ca-certificates gnupg openssl postgresql ufw debian-keyring debian-archive-keyring apt-transport-https
  local major=0
  command -v node >/dev/null && major="$(node -p 'process.versions.node.split(".")[0]')"
  if [ "$major" -lt 20 ]; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
    apt-get install -y -q nodejs
  fi
  if ! command -v caddy >/dev/null; then
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' -o /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -q
    apt-get install -y -q caddy
  fi
  echo "Node $(node --version), $(psql --version | head -1), $(caddy version | awk '{print "Caddy " $1}')"
}

collect_settings() {
  if [ -f "$ENV_FILE" ]; then
    say "Keeping your settings from $ENV_FILE"
    # shellcheck disable=SC1090
    DOMAIN="$(grep -E '^SITE_DOMAIN=' "$ENV_FILE" | cut -d= -f2-)"
    GENERATED_PW=''
    return
  fi
  local ip dashed
  ip="$(public_ip)"; dashed="${ip//./-}"
  say "A few questions (press Enter to accept the suggestion in brackets)"
  DOMAIN="${HT_DOMAIN:-$(ask "1/4  Web address. Your own domain, or Enter for [${dashed}.sslip.io]: ")}"
  DOMAIN="${DOMAIN:-${dashed}.sslip.io}"
  TZ_IN="${HT_TZ:-$(ask "2/4  Your time zone, e.g. Europe/London or Asia/Dubai [UTC]: ")}"
  TZ_IN="${TZ_IN:-UTC}"
  [ -f "/usr/share/zoneinfo/$TZ_IN" ] || fail "\"$TZ_IN\" is not a time zone name. Examples: Europe/London, Asia/Dubai, America/New_York."
  PW="${HT_PASSWORD-$(ask_secret "3/4  Password for the website, 10+ characters, no spaces or quotes (Enter = make one for me): ")}"
  GENERATED_PW=''
  if [ -z "$PW" ]; then PW="$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)"; GENERATED_PW="$PW"; fi
  [ "${#PW}" -ge 10 ] || fail "the password must be at least 10 characters."
  case "$PW" in *[[:space:]]*|*\'*|*\"*|*\\*|*\$*) fail "the password can't contain spaces, quotes, backslashes or \$.";; esac
  KEY="${HT_CLAUDE_KEY-$(ask_secret "4/4  Claude API key for the lab reader (Enter to skip): ")}"
  case "$KEY" in ''|sk-ant-*) ;; *) fail "that doesn't look like a Claude API key (they start with sk-ant-).";; esac
}

setup_database() {
  say "Setting up the database"
  systemctl enable --now postgresql >/dev/null 2>&1 || true
  if [ -f "$ENV_FILE" ]; then
    DATABASE_URL="$(grep -E '^DATABASE_URL=' "$ENV_FILE" | cut -d= -f2-)"
  else
    local db_pass; db_pass="$(openssl rand -hex 24)"
    if sudo -u postgres psql -tAc "select 1 from pg_roles where rolname='$DB_USER'" | grep -q 1; then
      sudo -u postgres psql -q -v ON_ERROR_STOP=1 -c "alter role $DB_USER with login password '$db_pass'"
    else
      sudo -u postgres psql -q -v ON_ERROR_STOP=1 -c "create role $DB_USER with login password '$db_pass'"
    fi
    DATABASE_URL="postgres://$DB_USER:$db_pass@127.0.0.1:5432/$DB_NAME"
  fi
  # The app's user owns its database, so it may always create its tables.
  if ! sudo -u postgres psql -tAc "select 1 from pg_database where datname='$DB_NAME'" | grep -q 1; then
    sudo -u postgres createdb -O "$DB_USER" "$DB_NAME"
  fi
}

write_env() {
  [ -f "$ENV_FILE" ] && return
  say "Saving settings to $ENV_FILE (readable by root and the app only)"
  ( umask 077; cat > "$ENV_FILE" <<EOF
# Hospital Tower settings. After editing: systemctl restart $SERVICE
NODE_ENV=production
HOST=127.0.0.1
PORT=8080
SITE_DOMAIN=$DOMAIN
TZ=$TZ_IN
APP_PASSWORD=$PW
DATABASE_URL=$DATABASE_URL
ANTHROPIC_API_KEY=$KEY
# The AI agent that reads your chat messages: low, medium or high effort; AGENT=off turns it off
AGENT_EFFORT=medium
# /think and lab reports think harder: high, xhigh or max
THINK_EFFORT=high
REMINDER_TIME=16:00
REMINDER_DAYS=0,1,2,3,4,5,6

# WhatsApp: fill in all five (or none), then restart. Webhook: https://$DOMAIN/webhook/whatsapp
WHATSAPP_TOKEN=
WHATSAPP_APP_SECRET=
WHATSAPP_VERIFY_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
OWNER_WHATSAPP=
WHATSAPP_REMINDER_TEMPLATE=

# Telegram: run  bash $APP_DIR/deploy/telegram-setup.sh
TELEGRAM_BOT_TOKEN=
TELEGRAM_OWNER_ID=
EOF
  )
  chown root:"$APP_USER" "$ENV_FILE"
  chmod 640 "$ENV_FILE"
}

install_app() {
  say "Installing the app"
  id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --no-create-home --home-dir "$APP_DIR" --shell /usr/sbin/nologin "$APP_USER"
  ( cd "$APP_DIR" && npm ci --omit=dev --no-audit --no-fund --loglevel=error )
  chmod -R a+rX "$APP_DIR"
}

install_service() {
  say "Starting the app as a service"
  cat > "/etc/systemd/system/$SERVICE.service" <<EOF
[Unit]
Description=Hospital Tower
After=network-online.target postgresql.service
Wants=network-online.target postgresql.service

[Service]
Type=simple
User=$APP_USER
Group=$APP_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=$ENV_FILE
ExecStart=$(command -v node) server.js
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable "$SERVICE" >/dev/null 2>&1
  systemctl restart "$SERVICE"
}

install_caddy_and_firewall() {
  say "Turning on HTTPS for $DOMAIN and the firewall"
  cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
	encode gzip
	reverse_proxy 127.0.0.1:8080
}
EOF
  systemctl enable caddy >/dev/null 2>&1
  systemctl restart caddy
  ufw allow OpenSSH >/dev/null
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null
}

check_health() {
  say "Checking the app"
  for _ in $(seq 1 20); do
    if curl -fsS --max-time 2 http://127.0.0.1:8080/healthz >/dev/null 2>&1; then echo "The app is running."; return 0; fi
    sleep 1
  done
  echo "The app did not answer. Its last log lines:"
  journalctl -u "$SERVICE" -n 25 --no-pager || true
  fail "send these lines to whoever helps you."
}

main() {
  if [ -z "${HT_SKIP_SYSTEM:-}" ]; then install_packages; fi
  collect_settings
  setup_database
  id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --no-create-home --home-dir "$APP_DIR" --shell /usr/sbin/nologin "$APP_USER"
  write_env
  install_app
  if [ -n "${HT_SKIP_SYSTEM:-}" ]; then say "Skipped services (test mode)"; return; fi
  install_service
  install_caddy_and_firewall
  check_health
  say "Done"
  echo "Open:      https://$DOMAIN   (the first visit can take a minute while the HTTPS certificate is issued)"
  if [ -n "$GENERATED_PW" ]; then echo "Password:  $GENERATED_PW   <- write it down now; it is also in $ENV_FILE"; fi
  echo "WhatsApp webhook URL: https://$DOMAIN/webhook/whatsapp"
  echo "Change settings: nano $ENV_FILE   then: systemctl restart $SERVICE"
  echo "See logs:        journalctl -u $SERVICE -f"
  echo "Update the app:  bash $APP_DIR/deploy/update.sh"
  echo "Connect Telegram: bash $APP_DIR/deploy/telegram-setup.sh"
}

main "$@"
