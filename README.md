# Today Sign Panel — Chronograph UI (v2.5.0)

Single-port multi-protocol proxy panel with a **luxury chronograph identity**
(dark charcoal dial, brushed-gold rings and tick marks around the Earth globe,
cream Persian/English typography, instrument-panel cards, stats as gauges).
Ocean/Forest themes keep their palettes with the same gold detailing.

## Core

Built on the core of [illay0569/Todaysign-Panel](https://github.com/illay0569/Todaysign-Panel)
v1.12.1 (MIT, see `LICENSE` — original copyright notices kept). The backend/core
behavior is kept; only the UI layer was replaced (embedded assets in `index.js`,
source in `assets/`, re-embedded with `npm run build:assets`) and UI text translated
to English.

## In-panel update (v2.2.0)

The panel's **Update** button is enabled by default and checks
[`illay0569/todaysign-panel-vpn`](https://github.com/illay0569/todaysign-panel-vpn)
releases. When a newer release exists it downloads it (uploaded
`todaysign-Panel-v<version>.zip` asset when present, otherwise the release
tag's source zipball), validates version/package, installs dependencies,
backs up `auth.json`/`state.json`/`users.json`/`traffic.json`/
`custom-configs.json`, restarts into the new version and rolls back on
failure — data, users and subscription links are preserved. Each new version
must be published as a GitHub release (tag `v<version>`) on that repo for the
button to offer it. Override with `todaysign_UPDATE_REPO=owner/repo`, or
disable with `todaysign_UPDATE_REPO=off`. One-click apply needs the default
launcher (supervised run); otherwise the dialog explains why and links the
release page.

Stack: Node.js ≥ 18, Express + `ws` (only runtime deps). On first boot the panel
downloads and verifies the **sing-box** and **Xray-core** engines (and can use a
Cloudflare Argo tunnel). Storage is JSON files in the data directory
(`auth.json`, `users.json`, `custom-configs.json`, `traffic.json`, `state.json`, …) —
keep that directory on persistent storage / a volume.

## Why it works on services that give only one port

Everything public shares **one TCP port**: `PORT` env (default `8080`).

- The Express app serves the panel (`/todaysign`), login/setup, assets,
  health (`/healthz`) and subscriptions (`/sub/<token>`, base64/raw/Clash/sing-box/
  Xray-fragment formats, `Subscription-Userinfo` header, browser info page)
  on that port.
- Proxy transports ride the same port: WebSocket / HTTPUpgrade upgrades and
  gRPC / XHTTP streams are accepted by the built-in gateway on the same HTTP(S)
  server and handed to sing-box / Xray inbounds that listen only on
  `127.0.0.1` ephemeral ports. No extra public ports are opened.
- Behind a platform HTTPS domain (Railway, Botkeep, …) clients connect to
  `443` and the platform forwards to the single `PORT`; configs use
  VLESS / VMess / Trojan / Shadowsocks over WS, HTTPUpgrade, gRPC and XHTTP.

So a host that exposes exactly one port (or one HTTPS domain) is enough.


## VLESS Encryption (v2.2.0)

Current Xray clients refuse plain VLESS to a public address
(`vless without TLS or other encryption is prohibited unless the server
address is a private IP or domain`). Plain (no-TLS) VLESS configs therefore
carry **VLESS Encryption** (`mlkem768x25519plus`) by default:

- On first start the panel generates a keypair with the bundled Xray
  binary (`xray vlessenc`, X25519 authentication; the per-connection
  ephemeral exchange is ML-KEM-768 + X25519), or an equivalent Node
  X25519 pair if the binary is unavailable. The pair is stored only in
  the data directory (`state.json`, mode `0600`) and reused across
  restarts/updates so issued links stay stable. It is never committed.
  A fixed pair can be supplied with `VLESS_ENCRYPTION_DECRYPTION` /
  `VLESS_ENCRYPTION_ENCRYPTION`.
- Plain VLESS share links and base64/raw subscriptions carry
  `encryption=<client string>`; Clash/mihomo YAML carries the
  `encryption:` field (needs mihomo ≥ 1.19.14); the Xray fragment export
  carries it in the outbound user. TLS VLESS configs are unchanged
  (`encryption=none`, TLS already protects them).
- Server side: sing-box has no VLESS Encryption support, so encrypted
  streams are terminated by a local Xray inbound (`decryption`) and then
  routed back into the gateway as plain VLESS per user — per-user
  volume/time limits, traffic metering and the panel outbound (egress)
  route keep applying exactly as for plain connections.
- sing-box subscriptions keep the plain VLESS variant (sing-box cannot
  do VLESS Encryption) and the server still accepts plain VLESS, so
  sing-box apps keep working; only Xray/Clash links are encrypted. Be
  aware plain VLESS therefore remains accepted for compatibility.
- Toggle: **Available protocols → VLESS Encryption** in the panel
  (applies immediately; refresh the subscription in the app afterwards),
  or `ENABLE_VLESS_ENCRYPTION=false` in the environment (the env var
  wins over the panel toggle). If the Xray engine cannot start (e.g. an
  old pinned `XRAY_VERSION` < 25.9.5), the panel falls back to plain
  links instead of advertising encryption it cannot decrypt. The
  bundled Xray-core is pinned to 26.11.9 for this.

## Public address / TLS detection (v2.4.0)

Many one-port hosts give an **HTTPS public address** (TLS terminated at the
provider edge, e.g. `https://todaysign.go.altare.global`) while the panel
itself listens on plain HTTP on the assigned `PORT`. Configs must then use
port `443` (or the forwarded TLS port) with `security=tls`, `sni` and Host
header set to the public host — not the internal port with plain transport.

Detection precedence, highest first:

1. **Environment**: `PUBLIC_URL=https://your-domain.example[:port]` (full
   address), or `PUBLIC_HOST` + `PUBLIC_SCHEME` + `PUBLIC_PORT`.
   `PUBLIC_SCHEME`/`PUBLIC_PORT` alone modify the detected address.
   Existing `SUB_BASE` / `PUBLIC_BASE_URL` / `DOMAIN` (with scheme or port),
   `FORCE_HTTPS=true`, `LINK_PORT` and `LINK_TLS` keep working.
2. **Panel Settings**: Overview → *Check public connection* → *Public
   address override* (persisted in the data directory; empty = automatic).
3. **Proxy headers** of the current request: `X-Forwarded-Proto/Host/Port`,
   RFC 7239 `Forwarded`, `X-Forwarded-Ssl`, Cloudflare `cf-visitor`. With
   `proto=https` and no forwarded port, an internal authority port is
   stripped (443); `X-Forwarded-Port` is used when present.
4. **Learned origin**: any request carrying forwarded HTTPS (panel visit or
   subscription fetch, no login needed) is learned and persisted, so later
   subscription fetches without proxy headers still generate TLS configs.
   An unauthenticated request cannot replace a different learned host.
5. **Default**: known edge domains / `FORCE_HTTPS` → `https://host:443`;
   otherwise plain `http://host:PORT` (direct VPS/Docker, unchanged, with
   VLESS Encryption on plain VLESS).

The Overview network card shows the detected public address and its source
(env / settings / header / learned / default), and the network check probes
that endpoint. Behind a provider TLS edge, gRPC and Shadowsocks-WS configs
stay hidden (gRPC needs HTTP/2 end-to-end to the gateway, which an
HTTP/1.1 reverse-proxy upstream cannot carry); VLESS/VMess/Trojan over
WS/HTTPUpgrade/XHTTP use TLS to the edge (ALPN `http/1.1`, XHTTP `h2`).
After updating, open the panel once through its public HTTPS address (or
refresh the subscription), then refresh the subscription in the app.

## Install

Docker (one port, persistent volume):

```bash
docker build -t todaysign-panel-vpn .
docker run -d --name todaysign-panel -p 8080:8080 -v todaysign-data:/data todaysign-panel-vpn
# open http://YOUR-SERVER:8080/todaysign and create the admin password
```

Railway / similar one-port Node hosts: deploy this repo, attach a volume at
`/data`, generate a domain targeting port `8080` (or the platform `PORT`),
healthcheck path `/healthz`, one replica, no app sleeping. Then open
`https://YOUR-DOMAIN/todaysign`.

Plain Node / VPS:

```bash
bash install.sh            # clones/updates into /opt/todaysign-panel-vpn, systemd service, PORT=8080
# or manually:
npm ci --omit=dev && PORT=8080 todaysign_DATA_DIR=/var/lib/todaysign node index.js
```

Optional env: `SETUP_KEY` (require a key on first setup), `DOMAIN`,
`PUBLIC_URL` / `PUBLIC_HOST` / `PUBLIC_PORT` / `PUBLIC_SCHEME`,
`PUBLIC_BASE_URL`, `FORCE_HTTPS=true`, `LINK_PORT`, `LINK_TLS`,
`todaysign_DATA_DIR`,
`todaysign_UPDATE_REPO` (see above), `ENABLE_VLESS_ENCRYPTION=false`
(see VLESS Encryption above).

## Features (vs reference panel)

Kept from the reference core: user management (volume/time limits, protocols,
archive/restore, backup import/export, renew/reset/disconnect/rotate), shared +
per-user subscriptions in all formats with smart operator/ISP filters
(`?isp=`, `?proto=`, `?limit=`, `?format=fragment`), config list with browser
ping, Customize studio (custom configs, clean-IP scanner, smart builder,
Xray Fragment / sing-box outbound export, panel outbound through another
server), traffic stats + monthly cap, network/public-address checks,
engine status, QR codes, subscription info page for end users.

Changed/omitted: UI is the Today Sign VPN design in English (reference UI was
Persian RTL); Vazir fonts dropped; in-panel update off by default (above);
reference docs site / Persian guides not included. Everything else is the
reference behavior.

## Tests

```bash
npm test            # smoke: boot on one port, setup/login, user CRUD,
                    # subscription base64+header, browser info page, earth asset
npm run test:configs  # reference config-studio suite (needs todaysign_TEST_SINGBOX
                      # and todaysign_TEST_XRAY pointing at local core binaries)
npm run test:vless    # VLESS Encryption unit tests; with todaysign_TEST_XRAY
                      # and todaysign_TEST_SINGBOX set, also end-to-end traffic
                      # through WS/HTTPUpgrade/gRPC/XHTTP with real cores
```

## License

MIT. Based on Todaysign-Panel © 2026 illay0569 / TodaysignVPN-Main.

## Themes and languages (v2.1.0)

- **Themes:** Light (default, Today Sign VPN design 2), Dark, Ocean, Forest,
  and Auto (follows the device `prefers-color-scheme`). Switcher is in the
  panel top bar, on the login page, and on the subscription info page;
  the choice is saved in the browser (`localStorage`).
- **Languages:** English (default; Persian browsers start in Persian) and
  Persian (فارسی) with full RTL layout, bundled Vazirmatn font (OFL, served
  locally — no CDN), Jalali dates and Persian digits where dates are shown.
  Language switcher sits next to the theme switcher and is saved per browser.
  The subscription info page is bilingual too; subscription links/formats
  for apps are unchanged.
