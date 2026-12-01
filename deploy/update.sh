#!/usr/bin/env bash
# Hospital Tower: pull the latest code from GitHub and restart. Run as root on the Droplet:
#   bash /opt/hospital-tower/deploy/update.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
[ "$(id -u)" -eq 0 ] || { echo "Run this as root."; exit 1; }
git pull --ff-only
npm ci --omit=dev --no-audit --no-fund --loglevel=error
chmod -R a+rX .
systemctl restart hospital-tower
for _ in $(seq 1 20); do
  if curl -fsS --max-time 2 http://127.0.0.1:8080/healthz >/dev/null 2>&1; then echo "Updated and running."; exit 0; fi
  sleep 1
done
echo "The app did not come back. Last log lines:"
journalctl -u hospital-tower -n 25 --no-pager
exit 1
