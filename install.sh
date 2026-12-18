#!/usr/bin/env bash
# Today Sign Panel installer / updater for Ubuntu/Debian VPS.
# Idempotent: re-running updates the code and keeps all data.
# Usage:
#   sudo bash install.sh                 # install or update panel only
#   sudo bash install.sh --with-xray     # also download latest Xray-core
#   sudo bash install.sh --with-caddy    # also write a Caddy reverse-proxy snippet
#   sudo bash install.sh --port 2053     # panel port (default 2053)
set -euo pipefail

APP_DIR="/opt/todaysign-panel"
DATA_DIR="/var/lib/todaysign-panel"
SERVICE="todaysign-panel"
PANEL_PORT="2053"
WITH_XRAY=0
WITH_CADDY=0

while [ $# -gt 0 ]; do
  case "$1" in
    --with-xray) WITH_XRAY=1 ;;
    --with-caddy) WITH_CADDY=1 ;;
    --port) PANEL_PORT="$2"; shift ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done

if [ "$(id -u)" -ne 0 ]; then
  echo "ERROR: run as root: sudo bash install.sh" >&2; exit 1
fi
SRC_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ ! -f "$SRC_DIR/server.js" ]; then
  echo "ERROR: server.js not found next to install.sh ($SRC_DIR)" >&2; exit 1
fi

# --- Node.js >= 22.5 (needed for node:sqlite) ---
node_ok=0
if command -v node >/dev/null 2>&1; then
  ver="$(node -v | sed 's/^v//')"
  major="${ver%%.*}"; rest="${ver#*.}"; minor="${rest%%.*}"
  if [ "$major" -gt 22 ] || { [ "$major" -eq 22 ] && [ "$minor" -ge 5 ]; }; then node_ok=1; fi
fi
if [ "$node_ok" -ne 1 ]; then
  echo "Node.js >= 22.5 not found. Installing Node 22 from NodeSource..."
  if ! command -v curl >/dev/null 2>&1; then apt-get update -y && apt-get install -y curl ca-certificates; fi
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
echo "Node: $(node -v)"

# --- user + directories ---
id -u todaysign >/dev/null 2>&1 || useradd --system --home "$DATA_DIR" --shell /usr/sbin/nologin todaysign
mkdir -p "$APP_DIR" "$DATA_DIR"

# --- copy code (never touches data) ---
if [ "$SRC_DIR" != "$APP_DIR" ]; then
  cp -r "$SRC_DIR/server.js" "$SRC_DIR/package.json" "$SRC_DIR/lib" "$SRC_DIR/public" "$APP_DIR/"
  [ -f "$SRC_DIR/README.md" ] && cp "$SRC_DIR/README.md" "$APP_DIR/" || true
fi
chown -R todaysign:todaysign "$APP_DIR" "$DATA_DIR"
chmod 700 "$DATA_DIR"

# --- optional Xray-core ---
if [ "$WITH_XRAY" -eq 1 ]; then
  case "$(uname -m)" in
    x86_64) XARCH="64" ;;
    aarch64|arm64) XARCH="arm64-v8a" ;;
    *) echo "ERROR: unsupported architecture $(uname -m) for Xray download" >&2; exit 1 ;;
  esac
  echo "Downloading latest Xray-core (linux-$XARCH)..."
  command -v unzip >/dev/null 2>&1 || { apt-get update -y && apt-get install -y unzip; }
  TMP="$(mktemp -d)"
  curl -fsSL -o "$TMP/xray.zip" "https://github.com/XTLS/Xray-core/releases/latest/download/Xray-linux-$XARCH.zip"
  unzip -o -q "$TMP/xray.zip" -d "$TMP/xray"
  install -m 755 "$TMP/xray/xray" /usr/local/bin/xray
  [ -f "$TMP/xray/geoip.dat" ] && install -m 644 "$TMP/xray/geoip.dat" /usr/local/bin/geoip.dat || true
  [ -f "$TMP/xray/geosite.dat" ] && install -m 644 "$TMP/xray/geosite.dat" /usr/local/bin/geosite.dat || true
  rm -rf "$TMP"
  echo "Xray: $(/usr/local/bin/xray version | head -1)"
fi

# --- systemd service ---
# The panel runs as root by default so Xray can bind 443 and read TLS certs.
# To run unprivileged instead, set User=todaysign below and grant cap_net_bind_service.
cat > "/etc/systemd/system/$SERVICE.service" <<UNIT
[Unit]
Description=Today Sign Panel (V2Ray/Xray subscription panel)
After=network.target

[Service]
Type=simple
WorkingDirectory=$APP_DIR
Environment=PANEL_DATA_DIR=$DATA_DIR
Environment=PANEL_PORT=$PANEL_PORT
ExecStart=$(command -v node) $APP_DIR/server.js
Restart=always
RestartSec=3
LimitNOFILE=1048576

[Install]
WantedBy=multi-user.target
UNIT

# --- management command ---
cat > /usr/local/bin/todaysign-panel <<'CMD'
#!/usr/bin/env bash
case "${1:-status}" in
  start)   systemctl start todaysign-panel ;;
  stop)    systemctl stop todaysign-panel ;;
  restart) systemctl restart todaysign-panel ;;
  status)  systemctl status todaysign-panel --no-pager ;;
  logs)    journalctl -u todaysign-panel -f ;;
  update)  echo "Re-run install.sh from your panel source folder: sudo bash install.sh --with-xray" ;;
  *) echo "Usage: todaysign-panel {start|stop|restart|status|logs|update}" ;;
esac
CMD
chmod +x /usr/local/bin/todaysign-panel

# --- optional Caddy snippet (never overwrites an existing Caddyfile) ---
if [ "$WITH_CADDY" -eq 1 ]; then
  mkdir -p /etc/caddy
  cat > /etc/caddy/todaysign-panel.caddy <<CADDY
# Today Sign Panel behind Caddy (automatic HTTPS).
# 1) Point your domain's DNS A record to this server.
# 2) Replace panel.example.com with your domain.
# 3) Add this file to your Caddyfile:  import /etc/caddy/todaysign-panel.caddy
#    then: systemctl reload caddy
# Panel, subscription and info page all work through this one domain/port.
panel.example.com {
    reverse_proxy 127.0.0.1:$PANEL_PORT
}
CADDY
  echo "Caddy snippet written to /etc/caddy/todaysign-panel.caddy (edit the domain, then import it)."
fi

systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null
systemctl restart "$SERVICE"
sleep 2
if ! systemctl is-active --quiet "$SERVICE"; then
  echo "ERROR: service failed to start. Logs:" >&2
  journalctl -u "$SERVICE" -n 30 --no-pager >&2
  exit 1
fi

IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo ""
echo "============================================================"
echo " Today Sign Panel is running."
echo " Open:  http://${IP:-YOUR-SERVER-IP}:$PANEL_PORT/"
echo " First visit creates the admin account (choose a strong password)."
echo " Manage: todaysign-panel {start|stop|restart|status|logs}"
echo " Data:   $DATA_DIR  (back this up; Settings -> Download backup)"
echo "============================================================"
