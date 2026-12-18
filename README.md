# Today Sign Panel

A V2Ray/Xray subscription panel in the style of 3x-ui (Sanaei), with the light,
clean look of the Today Sign VPN app: off-white sheet (`#F5F2EC`), black primary
buttons, and a real Earth visual (NASA Blue Marble texture, public domain).

- **Zero external dependencies.** Node.js ≥ 22.5 only (`node:sqlite` for storage).
- **One port by default:** panel, subscription endpoint and the subscription
  info page all share the panel port (paths below). Proxy inbounds can share
  port 443 with them via Xray fallbacks (see *Single-port mode*).
- English UI, mobile-friendly, optional dark theme.

## Install (Ubuntu/Debian VPS)

Copy this folder to the server, then:

```bash
sudo bash install.sh --with-xray
```

Options: `--port 2053` (panel port), `--with-caddy` (writes a Caddy HTTPS
reverse-proxy snippet to `/etc/caddy/todaysign-panel.caddy`, never overwrites
your Caddyfile). The installer is idempotent: re-running it **updates the code
and keeps all data** in `/var/lib/todaysign-panel`.

Then open `http://YOUR-SERVER-IP:2053/` — the first visit creates the admin
account (minimum 10-character password). There is no default password.

Manage the service:

```bash
todaysign-panel status | start | stop | restart | logs
```

### Update

Copy the new version over and re-run the installer:

```bash
sudo bash install.sh --with-xray
```

Data, settings, clients and the database are preserved.

### Run without installing (local test)

```bash
PANEL_PORT=2053 PANEL_DATA_DIR=./data node server.js
npm test   # automated test suite on a throwaway port + temp DB
```

Environment variables: `PANEL_PORT`, `PANEL_HOST`, `PANEL_DATA_DIR`,
`PANEL_BASE_PATH`, `PANEL_SUB_PORT`, `PANEL_ADMIN_USER` + `PANEL_ADMIN_PASS`
(seed the first admin; forced password change at first login).

## Everyday use

1. **Settings → Server address / domain**: set the domain or IP clients connect
   to (used in share links). Without it, links use the host you opened the
   panel with.
2. **Inbounds → Add inbound**: e.g. VLESS + TCP + REALITY on port 443
   (keys/short ID auto-generate; pick a real dest site + matching SNI), or
   VLESS/VMess/Trojan over WebSocket/gRPC/XHTTP behind a CDN with TLS.
3. **Clients → Add client**: email/name, traffic limit, expiry, IP/device
   limits. UUID/password/subscription ID auto-generate.
4. **Share**: *Share / QR* gives the subscription link + QR and the direct
   config link + QR. Send the subscription link to the user:
   - Opening it in a **browser** shows the info page: remaining traffic,
     expiry/days left, status, every config with copy button + QR, and the
     subscription link itself.
   - Importing it into **Today Sign VPN / v2rayNG** (or Clash/Mihomo, JSON
     clients) returns the config list with traffic/expiry headers. This is
     content negotiation on the same URL; force a format any time with
     `?format=raw|json|clash|html`. `/sub/<id>/info` and `/info/<id>` always
     show the info page.
   - Clients sharing one **subscription ID** are grouped into one subscription
     (like 3x-ui), so one link can carry several configs.

Expired or over-traffic clients are auto-disabled (removed from the Xray
config and subscriptions) by a once-a-minute check, and re-enabled
automatically if you extend expiry / raise the limit / reset traffic.
Optional per-client traffic-reset cycles and auto-renewal are in the client form.

## Single-port mode

**What already shares one port:** the panel (`/` or your secret base path),
the subscription endpoint (`/sub/<subId>`) and the info page — all on the panel
port. No extra port is needed for them, and a separate subscription port is
only an option (Settings → Subscription), not a requirement.

**Sharing the proxy port too (e.g. only 443 open):**

1. Settings → set a **secret panel base path** (e.g. `/panel-x7k2`), restart panel.
2. Create a **VLESS or Trojan** inbound on **443** with **TLS** (real cert) or
   **REALITY**, transport TCP.
3. Edit that inbound → **Apply single-port preset**. This adds Xray fallbacks:
   HTTP paths `/sub/…` and your panel path are forwarded to the panel port
   (`127.0.0.1:2053`, PROXY protocol `xver: 1`); everything else is handled as
   proxy traffic. You can add a default fallback `dest` (a decoy website on
   another local port) in the fallbacks JSON.
4. Point your domain at the server; clients connect to `domain:443`, and
   `https://domain/sub/<id>` + `https://domain/panel-x7k2/` work on the same 443.

**Honest limits:**

- Fallbacks work for **VLESS/Trojan over TCP with TLS** (path/SNI/ALPN routing).
  With **REALITY**, unauthenticated traffic already falls back to the REALITY
  `dest` site; path-based fallback to the panel is a TLS feature — for REALITY
  inbounds, keep the panel/subscription on their own port or behind Caddy, or
  use a separate TLS inbound on 443 for the single-port pattern.
- **Shadowsocks** (TCP+UDP, no TLS handshake to route on) and **WireGuard**
  (UDP) cannot share the TCP 443 port this way; they need their own ports.
  VMess/HTTP/SOCKS/dokodemo-door inbounds likewise use their own ports
  (a fallback `dest` can point at them, but they can't be the 443 front door).
- Two inbounds cannot bind the same port; fallbacks route *to* other local
  ports, which don't need to be open in the firewall.

## 3x-ui feature parity

Implemented:

- Protocols: VLESS, VMess, Trojan, Shadowsocks, **WireGuard**, HTTP,
  SOCKS (mixed-style, UDP on), dokodemo-door/tunnel.
- Transports: TCP (raw), WebSocket, gRPC, HTTPUpgrade, XHTTP, mKCP.
  Security: none / TLS / REALITY, XTLS Vision flow, uTLS fingerprint, ALPN,
  sniffing, per-inbound external address/port for links (CDN fronting).
- Fallbacks (name/ALPN/path/dest/xver) + one-click single-port preset.
- Clients: quota, expiry, IP limit (optional enforcement from the Xray access
  log), HWID device limit (when the app sends `x-hwid`), traffic-reset cycles,
  auto-renewal, online status + seen IPs, share links + QR, subscriptions.
- Bulk create, bulk enable/disable/delete/reset/extend/add-traffic, delete
  expired/depleted, inbound clone, inbound traffic reset, search.
- Per-client and per-inbound traffic statistics (Xray `statsquery` API),
  dashboard CPU/RAM/disk/uptime, Xray version/status, 14-day traffic chart,
  online users list.
- Subscription server: base64 + `subscription-userinfo` / `profile-title` /
  `profile-update-interval` headers, JSON format, Clash/Mihomo YAML (UA
  auto-detect), browser info page, remark template, sub path/domain/port.
- Xray config template editing (merged with generated inbounds), separate
  outbounds + routing/balancer JSON editors, generated-config viewer,
  `xray run -test` validation before (re)start, geoip/geosite update button.
- Panel SSL cert/key settings, secret base path, login rate limiting,
  scrypt password hashing, httpOnly sessions, TOTP 2FA, multi-admin
  (super/admin roles), API tokens (Bearer), REST API (same API the UI uses).
- Telegram + Discord notifications (login, expiry/renewal, 80%/exhausted
  traffic, Xray crash), DB backup download / restore / send-to-Telegram,
  panel/Xray/access log viewer, dark theme.

Not implemented (deliberately, for now):

- **AmneziaWG, TUIC v5, Hysteria2, MTProto, TUN inbounds** — these are not
  Xray-core protocols; 3x-ui runs them as in-process servers. This panel
  manages Xray only. (WireGuard *is* supported, via Xray's WireGuard inbound.)
- **Multi-node** management / cloning inbounds to other servers.
- **One-click WARP/NordVPN/PIA** outbound registration — you can paste such
  outbounds manually in Xray / Advanced → Outbounds.
- **Telegram/Discord management bot** (commands) — notifications only.
- **ACME certificate issuance** in-panel — use Caddy (snippet included) or
  certbot and point the panel/inbound cert paths at the files.
- **Custom subscription page templates**, sing-box subscription format,
  outbound latency/speed tests, 13-language UI (English only).
- IP-limit enforcement is opt-in and based on access-log IPs in a 10-minute
  window (NAT can cause false positives — same caveat as 3x-ui).

## Security notes

- No default credentials: first visit creates the admin, or seed via
  `PANEL_ADMIN_USER`/`PANEL_ADMIN_PASS` (forced change). Passwords are hashed
  with scrypt; sessions are httpOnly cookies; logins are rate-limited
  (10 failures → 15-minute lock per IP+username); enable TOTP 2FA.
- Put the panel behind HTTPS (Caddy snippet in `deploy/`) and/or a secret base
  path, and firewall the panel port if you use the single-port 443 pattern.
- The Xray API inbound listens on `127.0.0.1` only. The database backup
  contains client credentials and admin password hashes — store it privately.
- Telegram/Discord tokens are entered by you in Settings, stored only in the
  local database, and never displayed again.
- The service runs as root so Xray can bind 443 and read TLS certificates.
  If you don't need privileged ports, set `User=todaysign` in the systemd unit.

## REST API (summary)

Same API the UI uses, under the panel base path. Auth: session cookie or
`Authorization: Bearer <api-token>`. Mutating cookie requests need header
`X-Panel-Request: 1` (CSRF guard).

`GET /api/status`, `POST /api/setup|login|logout`, `GET /api/me`,
`GET /api/dashboard`, `GET /api/online`,
`GET|POST /api/inbounds`, `PUT|DELETE /api/inbounds/:id`,
`POST /api/inbounds/:id/toggle|clone|reset-traffic|fallback-preset`,
`GET|POST /api/clients`, `POST /api/clients/bulk-create|bulk|delete-depleted`,
`PUT|DELETE /api/clients/:id`, `POST /api/clients/:id/toggle|reset-traffic`,
`GET /api/clients/:id/link|ips`,
`GET|PUT /api/settings`, `GET /api/xray/status|config`,
`POST /api/xray/start|stop|restart|test-config|geo-update`,
`GET|POST /api/admins`, `GET|POST|DELETE /api/api-tokens`,
`GET /api/backup`, `POST /api/restore|backup/telegram`, `GET /api/logs`.

## Credits / licenses

- QR codes: QRCode for JavaScript, © 2009 Kazuhiko Arase, MIT License
  (vendored in `public/qr.js`, bundled from the qrcode-terminal vendor copy).
- Earth texture: NASA Blue Marble (public domain), same asset as the
  Today Sign VPN app.
- Panel code: MIT.
