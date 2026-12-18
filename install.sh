#!/usr/bin/env bash
# Today Sign Panel (VPN app UI) — one-port install for a Linux VPS.
# Usage: bash install.sh [PORT]   (default 8080)
set -euo pipefail
PORT="${1:-8080}"
DIR=/opt/todaysign-panel-vpn
DATA=/var/lib/todaysign-panel-vpn
REPO=https://github.com/illay0569/todaysign-panel-vpn.git
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  echo "Node.js >= 18 is required. Install it first (https://nodejs.org)." >&2; exit 1
fi
if [ -d "$DIR/.git" ]; then git -C "$DIR" pull --ff-only; else git clone "$REPO" "$DIR"; fi
cd "$DIR" && npm ci --omit=dev --no-audit --no-fund
mkdir -p "$DATA"
cat > /etc/systemd/system/todaysign-panel-vpn.service <<UNIT
[Unit]
Description=Today Sign Panel (single port $PORT)
After=network.target
[Service]
WorkingDirectory=$DIR
Environment=PORT=$PORT
Environment=todaysign_DATA_DIR=$DATA
ExecStart=$(command -v node) index.js
Restart=always
RestartSec=3
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload && systemctl enable --now todaysign-panel-vpn
echo "Panel: http://YOUR-SERVER:$PORT/todaysign  (create the admin password on first open)"
echo "Only port $PORT needs to be open; panel, subscriptions and proxy transports share it."
