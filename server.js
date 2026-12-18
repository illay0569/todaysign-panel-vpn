'use strict';
/* Today Sign Panel - V2Ray/Xray subscription panel (3x-ui style).
   Node.js >= 22.5, zero external dependencies (node:sqlite).
   Panel + subscription + subscription info page share ONE port by default
   (panel at base_path or /, subscription at /<sub_path>/<subId>). */
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { DB } = require('./lib/db');
const { hashPassword, verifyPassword, verifyTotp, newTotpSecret } = require('./lib/auth');
const { GB, now, uid, uuid, randPassword, b64, esc, fmtBytes, x25519Keypair, shortId, HttpError, int, num, bool } = require('./lib/util');
const links = require('./lib/links');
const { buildConfig, XrayManager, DEFAULT_TEMPLATE } = require('./lib/xray');
const notify = require('./lib/notify');

const ROOT = __dirname;
const DATA_DIR = process.env.PANEL_DATA_DIR || path.join(ROOT, 'data');
const PUBLIC_DIR = path.join(ROOT, 'public');
const db = new DB(DATA_DIR);
const getSettings = () => db.allSettings();

// ---------- logging (ring buffer + file) ----------
const logRing = [];
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  logRing.push(line);
  if (logRing.length > 800) logRing.shift();
  try { fs.appendFileSync(path.join(DATA_DIR, 'panel.log'), line + '\n'); } catch {}
  if (process.env.PANEL_QUIET !== '1') console.log(line);
}

const xray = new XrayManager({ dataDir: DATA_DIR, getSettings, log });
xray.onUnexpectedExit = (code) => {
  if (code) notify.notify(getSettings(), 'xray', `Xray exited unexpectedly (code ${code}).`, log);
};

// ---------- boot-time settings (restart required to change) ----------
const bootSettings = getSettings();
function normalizeBase(p) {
  p = String(p || '').trim();
  if (!p || p === '/') return '';
  if (!p.startsWith('/')) p = '/' + p;
  return p.replace(/\/+$/, '');
}
const BASE_PATH = normalizeBase(process.env.PANEL_BASE_PATH ?? bootSettings.base_path);
const PANEL_PORT = int(process.env.PANEL_PORT, 0) || int(bootSettings.panel_port, 2053);
const PANEL_HOST = process.env.PANEL_HOST || bootSettings.panel_host || '0.0.0.0';
const SUB_PORT = int(process.env.PANEL_SUB_PORT, 0) || int(bootSettings.sub_port, 0);
const TICK_MS = int(process.env.PANEL_TICK_MS, 60000);

// Seed admin from env on first run (forced password change).
if (process.env.PANEL_ADMIN_USER && process.env.PANEL_ADMIN_PASS) {
  const count = db.get('SELECT COUNT(*) AS c FROM admins').c;
  if (count === 0) {
    db.run('INSERT INTO admins(username,pass_hash,role,must_change,created_at) VALUES(?,?,?,?,?)',
      process.env.PANEL_ADMIN_USER, hashPassword(process.env.PANEL_ADMIN_PASS), 'super', 1, now());
    log('Seeded admin from PANEL_ADMIN_USER env (password change required at first login)');
  }
}

// ---------- helpers ----------
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}
function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON body'); }
}
function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return (req.socket.remoteAddress || '').replace('::ffff:', '');
}
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function isSecureReq(req) {
  return !!(req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https');
}
function setSessionCookie(req, res, token) {
  const parts = [`ts_session=${token}`, `Path=${BASE_PATH || '/'}`, 'HttpOnly', 'SameSite=Lax', 'Max-Age=' + 7 * 24 * 3600];
  if (isSecureReq(req)) parts.push('Secure');
  res.setHeader('set-cookie', parts.join('; '));
}
function clearSessionCookie(req, res) {
  res.setHeader('set-cookie', `ts_session=; Path=${BASE_PATH || '/'}; HttpOnly; SameSite=Lax; Max-Age=0`);
}
function authAdmin(req) {
  const auth = String(req.headers.authorization || '');
  if (auth.startsWith('Bearer ')) {
    const hash = crypto.createHash('sha256').update(auth.slice(7).trim()).digest('hex');
    const tok = db.get('SELECT * FROM api_tokens WHERE token_hash=?', hash);
    if (tok && (!tok.expires_at || tok.expires_at > now())) {
      db.run('UPDATE api_tokens SET last_used_at=? WHERE id=?', now(), tok.id);
      return { id: 0, username: 'api:' + tok.name, role: 'admin', must_change: 0, viaToken: true };
    }
    return null;
  }
  const token = parseCookies(req).ts_session;
  if (!token) return null;
  const s = db.get('SELECT * FROM sessions WHERE token=? AND expires_at>?', token, now());
  if (!s) return null;
  return db.get('SELECT id,username,role,must_change,totp_enabled,created_at FROM admins WHERE id=?', s.admin_id) || null;
}
function requireAuth(req) {
  const admin = authAdmin(req);
  if (!admin) throw new HttpError(401, 'Not logged in');
  return admin;
}
function requireSuper(admin) {
  if (admin.role !== 'super') throw new HttpError(403, 'Super admin required');
}
const loginAttempts = new Map(); // ip|username -> {fails, lockedUntil}
function checkLoginRate(ip, username) {
  const key = ip + '|' + username;
  const rec = loginAttempts.get(key);
  if (rec && rec.lockedUntil > now()) throw new HttpError(429, 'Too many failed logins. Try again in a few minutes.');
  return key;
}
function recordLoginFail(key) {
  const rec = loginAttempts.get(key) || { fails: 0, lockedUntil: 0 };
  rec.fails++;
  if (rec.fails >= 10) { rec.lockedUntil = now() + 15 * 60 * 1000; rec.fails = 0; }
  loginAttempts.set(key, rec);
}

// Regenerate xray.json from DB; restart Xray if it is running (or autostart).
let regenTimer = null;
function regenerate(reason = '') {
  let config;
  try {
    config = buildConfig(db, getSettings(), DATA_DIR);
  } catch (e) {
    log('Config generation failed: ' + e.message);
    return { ok: false, error: 'Invalid Xray template/outbounds/routing JSON: ' + e.message };
  }
  xray.writeConfig(config);
  const settings = getSettings();
  clearTimeout(regenTimer);
  regenTimer = setTimeout(async () => {
    try {
      if (xray.status().running) { const r = await xray.restart(); log(`Xray restarted (${reason}): ${r.message}`); }
      else if (settings.xray_auto_start === '1' && xray.binExists()) { const r = await xray.start(); log(`Xray autostart (${reason}): ${r.message}`); }
    } catch (e) { log('Xray restart error: ' + e.message); }
  }, 250);
  return { ok: true, config };
}

// ---------- validation / shaping ----------
function validateInbound(body, existing) {
  const b = { ...(existing || {}), ...body };
  const protocol = String(b.protocol || 'vless').toLowerCase();
  if (!links.PROTOCOLS.includes(protocol)) throw new HttpError(400, 'Unsupported protocol: ' + protocol);
  const transport = String(b.transport || 'tcp').toLowerCase();
  if (!links.TRANSPORTS.includes(transport)) throw new HttpError(400, 'Unsupported transport: ' + transport);
  let security = String(b.security || 'none').toLowerCase();
  if (!['none', 'tls', 'reality'].includes(security)) throw new HttpError(400, 'Unsupported security: ' + security);
  if (['shadowsocks', 'wireguard', 'socks', 'dokodemo-door'].includes(protocol)) security = 'none';
  const port = int(b.port, 0);
  if (port < 1 || port > 65535) throw new HttpError(400, 'Port must be 1-65535');
  const listen = String(b.listen || '').trim();
  const clash = db.get('SELECT id FROM inbounds WHERE port=? AND listen=? AND id<>?', port, listen, existing ? existing.id : 0);
  if (clash) throw new HttpError(400, `Port ${port} is already used by another inbound. Use fallbacks to share one port (see README: Single-port mode).`);
  let fallbacks = b.fallbacks ?? '[]';
  if (typeof fallbacks !== 'string') fallbacks = JSON.stringify(fallbacks);
  try { if (!Array.isArray(JSON.parse(fallbacks))) throw new Error(); }
  catch { throw new HttpError(400, 'Fallbacks must be a JSON array, e.g. [{"path":"/sub","dest":"127.0.0.1:2053","xver":1}]'); }
  const out = {
    remark: String(b.remark || protocol).slice(0, 120),
    protocol, listen, port, transport, security,
    sni: String(b.sni || '').trim(),
    alpn: String(b.alpn || '').trim(),
    fingerprint: String(b.fingerprint || 'chrome').trim(),
    allow_insecure: bool(b.allow_insecure) ? 1 : 0,
    path: String(b.path || '/'),
    host: String(b.host || '').trim(),
    service_name: String(b.service_name || '').trim(),
    xhttp_mode: String(b.xhttp_mode || 'auto'),
    reality_dest: String(b.reality_dest || '').trim(),
    reality_server_names: String(b.reality_server_names || '').trim(),
    reality_private_key: String(b.reality_private_key || '').trim(),
    reality_public_key: String(b.reality_public_key || '').trim(),
    reality_short_ids: String(b.reality_short_ids || '').trim(),
    cert_file: String(b.cert_file || '').trim(),
    key_file: String(b.key_file || '').trim(),
    ss_method: String(b.ss_method || 'aes-256-gcm'),
    wg_secret_key: String(b.wg_secret_key || '').trim(),
    wg_public_key: String(b.wg_public_key || '').trim(),
    wg_mtu: int(b.wg_mtu, 1420),
    tunnel_address: String(b.tunnel_address || '').trim(),
    tunnel_port: int(b.tunnel_port, 0),
    fallbacks,
    external_address: String(b.external_address || '').trim(),
    external_port: int(b.external_port, 0),
    sniffing: b.sniffing === undefined ? 1 : (bool(b.sniffing) ? 1 : 0),
    total_gb: num(b.total_gb, 0),
    expiry_ms: int(b.expiry_ms, 0),
    enabled: b.enabled === undefined ? 1 : (bool(b.enabled) ? 1 : 0),
  };
  if (security === 'reality' && !out.reality_private_key) {
    const kp = x25519Keypair('base64url');
    out.reality_private_key = kp.privateKey;
    out.reality_public_key = kp.publicKey;
    if (!out.reality_short_ids) out.reality_short_ids = shortId();
    if (!out.reality_dest) out.reality_dest = 'www.microsoft.com:443';
    if (!out.reality_server_names) out.reality_server_names = out.sni || 'www.microsoft.com';
  }
  if (protocol === 'wireguard' && !out.wg_secret_key) {
    const kp = x25519Keypair('base64');
    out.wg_secret_key = kp.privateKey;
    out.wg_public_key = kp.publicKey;
  }
  return out;
}
const INBOUND_COLS = ['remark','protocol','listen','port','transport','security','sni','alpn','fingerprint','allow_insecure','path','host','service_name','xhttp_mode','reality_dest','reality_server_names','reality_private_key','reality_public_key','reality_short_ids','cert_file','key_file','ss_method','wg_secret_key','wg_public_key','wg_mtu','tunnel_address','tunnel_port','fallbacks','external_address','external_port','sniffing','total_gb','expiry_ms','enabled'];

function validateClient(body, inbound, existing) {
  const b = { ...(existing || {}), ...body };
  const email = String(b.email || '').trim();
  if (!email) throw new HttpError(400, 'Client email/name is required');
  if (!/^[\w.@+-]+$/.test(email)) throw new HttpError(400, 'Email/name may contain letters, digits and . _ @ + - only (it is the Xray stats key)');
  const out = {
    inbound_id: inbound.id,
    email,
    uuid: String(b.uuid || '').trim() || uuid(),
    password: String(b.password || '') || randPassword(18),
    flow: String(b.flow || ''),
    sub_id: String(b.sub_id || '').trim() || uid(8),
    traffic_limit_gb: num(b.traffic_limit_gb, 0),
    expiry_ms: int(b.expiry_ms, 0),
    ip_limit: int(b.ip_limit, 0),
    hwid_limit: int(b.hwid_limit, 0),
    reset_period_days: int(b.reset_period_days, 0),
    renew_days: int(b.renew_days, 0),
    wg_public_key: String(b.wg_public_key || '').trim(),
    wg_private_key: String(b.wg_private_key || '').trim(),
    wg_allowed_ips: String(b.wg_allowed_ips || '').trim(),
    enabled: b.enabled === undefined ? 1 : (bool(b.enabled) ? 1 : 0),
  };
  if (inbound.protocol === 'wireguard') {
    if (!out.wg_private_key || !out.wg_public_key) {
      const kp = x25519Keypair('base64');
      out.wg_private_key = kp.privateKey; out.wg_public_key = kp.publicKey;
    }
    if (!out.wg_allowed_ips) {
      const count = db.get('SELECT COUNT(*) AS c FROM clients WHERE inbound_id=?', inbound.id).c;
      out.wg_allowed_ips = `10.0.0.${count + 2}/32`;
    }
  }
  if (out.flow && inbound.transport !== 'tcp') out.flow = '';
  return out;
}
const CLIENT_COLS = ['inbound_id','email','uuid','password','flow','sub_id','traffic_limit_gb','expiry_ms','ip_limit','hwid_limit','reset_period_days','renew_days','wg_public_key','wg_private_key','wg_allowed_ips','enabled'];

function clientView(c, inbound, settings, req) {
  const state = links.clientState(c, inbound);
  return {
    ...c,
    state,
    used_bytes: c.up + c.down,
    online: c.last_online_at > now() - 5 * 60 * 1000,
    link: links.shareLink(inbound, c, settings, req.headers.host),
    sub_link: links.subscriptionUrl(c.sub_id, settings, req),
  };
}
function inboundView(i) {
  const agg = db.get('SELECT COUNT(*) AS clients, COALESCE(SUM(up),0) AS cup, COALESCE(SUM(down),0) AS cdown FROM clients WHERE inbound_id=?', i.id);
  const online = db.get('SELECT COUNT(*) AS c FROM clients WHERE inbound_id=? AND last_online_at>?', i.id, now() - 5 * 60 * 1000).c;
  return { ...i, client_count: agg.clients, clients_up: agg.cup, clients_down: agg.cdown, online_clients: online };
}

// ---------- system stats ----------
let lastCpu = null;
function cpuPercent() {
  try {
    const line = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0].split(/\s+/).slice(1).map(Number);
    const idle = line[3] + (line[4] || 0);
    const total = line.reduce((a, b) => a + b, 0);
    if (!lastCpu) { lastCpu = { idle, total }; return 0; }
    const dTotal = total - lastCpu.total, dIdle = idle - lastCpu.idle;
    lastCpu = { idle, total };
    return dTotal > 0 ? Math.round(1000 * (1 - dIdle / dTotal)) / 10 : 0;
  } catch {
    const cpus = os.cpus();
    return Math.min(100, Math.round(1000 * os.loadavg()[0] / Math.max(1, cpus.length)) / 10);
  }
}
async function dashboard() {
  const settings = getSettings();
  let disk = { total: 0, free: 0 };
  try { const st = fs.statfsSync(DATA_DIR); disk = { total: st.blocks * st.bsize, free: st.bavail * st.bsize }; } catch {}
  const totals = db.get(`SELECT COUNT(*) AS clients, COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down,
    SUM(CASE WHEN last_online_at>? THEN 1 ELSE 0 END) AS online FROM clients`, now() - 5 * 60 * 1000);
  const inboundCount = db.get('SELECT COUNT(*) AS c, SUM(enabled) AS e FROM inbounds');
  const snapshots = db.all('SELECT * FROM traffic_snapshots WHERE ts>? ORDER BY ts', now() - 15 * 24 * 3600 * 1000);
  return {
    cpu_percent: cpuPercent(),
    cpu_cores: os.cpus().length,
    load: os.loadavg(),
    mem_total: os.totalmem(), mem_free: os.freemem(),
    disk_total: disk.total, disk_free: disk.free,
    uptime_sec: Math.floor(os.uptime()),
    panel_uptime_sec: Math.floor(process.uptime()),
    hostname: os.hostname(),
    xray: { ...xray.status(), version: await xray.version() },
    clients_total: totals.clients, clients_online: totals.online || 0,
    traffic_up: totals.up, traffic_down: totals.down,
    inbounds_total: inboundCount.c, inbounds_enabled: inboundCount.e || 0,
    snapshots,
    panel_port: PANEL_PORT, base_path: BASE_PATH, sub_port: SUB_PORT,
    server_address: settings.server_address,
  };
}

// ---------- subscription ----------
function subPairs(subId) {
  const rows = db.all('SELECT * FROM clients WHERE sub_id=? ORDER BY id', subId);
  return rows.map((client) => ({ client, inbound: db.get('SELECT * FROM inbounds WHERE id=?', client.inbound_id) }))
    .filter((p) => p.inbound);
}
function subUserinfo(pairs) {
  let up = 0, down = 0, total = 0, expire = 0, allLimited = pairs.length > 0;
  for (const { client } of pairs) {
    up += client.up; down += client.down;
    if (client.traffic_limit_gb > 0) total += Math.floor(client.traffic_limit_gb * GB);
    else allLimited = false;
    if (client.expiry_ms > 0 && (!expire || client.expiry_ms < expire)) expire = client.expiry_ms;
  }
  return { upload: up, download: down, total: allLimited ? total : 0, expire: expire ? Math.floor(expire / 1000) : 0 };
}
const APP_UA = /v2rayng|todaysign|sing-box|streisand|shadowrocket|quantumult|surge|hiddify|nekoray|v2raytun|foxray|happ|v2box|karing|loon|stash|egern/i;
function handleSubscription(req, res, subId, url, forceHtml = false) {
  const settings = getSettings();
  if (settings.sub_enabled !== '1') throw new HttpError(404, 'Subscription is disabled');
  const pairs = subPairs(subId);
  if (!pairs.length) throw new HttpError(404, 'Subscription not found');
  // HWID device limit (only when the client app sends an x-hwid header)
  const hwid = String(req.headers['x-hwid'] || '').trim();
  const hwidLimit = Math.max(0, ...pairs.map((p) => p.client.hwid_limit || 0));
  if (hwid && hwidLimit > 0) {
    const known = db.get('SELECT * FROM sub_devices WHERE sub_id=? AND hwid=?', subId, hwid);
    const count = db.get('SELECT COUNT(*) AS c FROM sub_devices WHERE sub_id=?', subId).c;
    if (!known && count >= hwidLimit) throw new HttpError(403, 'Device limit reached for this subscription');
    db.run('INSERT INTO sub_devices(sub_id,hwid,user_agent,last_seen) VALUES(?,?,?,?) ON CONFLICT(sub_id,hwid) DO UPDATE SET last_seen=excluded.last_seen, user_agent=excluded.user_agent',
      subId, hwid, String(req.headers['user-agent'] || '').slice(0, 200), now());
  }
  const usable = pairs.filter((p) => links.isUsable(p.client, p.inbound));
  const info = subUserinfo(pairs);
  const format = (url.searchParams.get('format') || '').toLowerCase();
  const ua = String(req.headers['user-agent'] || '');
  const accept = String(req.headers.accept || '');
  let mode = 'raw';
  if (forceHtml || format === 'html') mode = 'html';
  else if (format === 'json' && settings.sub_json_enabled === '1') mode = 'json';
  else if (format === 'clash' && settings.sub_clash_enabled === '1') mode = 'clash';
  else if (format === 'raw') mode = 'raw';
  else if (settings.sub_info_page === '1' && accept.includes('text/html') && !APP_UA.test(ua) && !/clash|mihomo/i.test(ua)) mode = 'html';
  else if (settings.sub_clash_enabled === '1' && /clash|mihomo/i.test(ua)) mode = 'clash';

  const headers = {
    'subscription-userinfo': `upload=${info.upload}; download=${info.download}; total=${info.total}; expire=${info.expire}`,
    'profile-title': 'base64:' + b64(settings.sub_profile_title || 'Today Sign'),
    'profile-update-interval': String(int(settings.sub_update_interval_hours, 12)),
    'cache-control': 'no-store',
  };
  if (mode === 'html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...headers });
    return res.end(infoPageHtml(pairs, usable, info, settings, req, subId));
  }
  if (mode === 'json') {
    const outbounds = usable.map((p) => links.clientOutbound(p.inbound, p.client, settings, req.headers.host)).filter(Boolean);
    const config = outbounds.map((ob) => ({
      log: { loglevel: 'warning' },
      inbounds: [{ tag: 'socks', port: 10808, listen: '127.0.0.1', protocol: 'socks', settings: { udp: true } }],
      outbounds: [ob, { tag: 'direct', protocol: 'freedom' }, { tag: 'blocked', protocol: 'blackhole' }],
      remarks: ob.tag,
    }));
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', ...headers });
    return res.end(JSON.stringify(config));
  }
  if (mode === 'clash') {
    res.writeHead(200, { 'content-type': 'text/yaml; charset=utf-8', ...headers });
    return res.end(links.clashYaml(usable, settings, req.headers.host));
  }
  const lines = usable.map((p) => links.shareLink(p.inbound, p.client, settings, req.headers.host)).filter(Boolean);
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', ...headers });
  res.end(b64(lines.join('\n')));
}

function infoPageHtml(pairs, usable, info, settings, req, subId) {
  const subUrl = links.subscriptionUrl(subId, settings, req);
  const used = info.upload + info.download;
  const pct = info.total > 0 ? Math.min(100, Math.round(1000 * used / info.total) / 10) : 0;
  const daysLeft = info.expire ? Math.max(0, Math.ceil((info.expire * 1000 - now()) / 86400000)) : null;
  const anyActive = usable.length > 0;
  const cards = pairs.map(({ client, inbound }) => {
    const state = links.clientState(client, inbound);
    const link = links.shareLink(inbound, client, settings, req.headers.host);
    const cUsed = client.up + client.down;
    const cTotal = client.traffic_limit_gb > 0 ? client.traffic_limit_gb * GB : 0;
    return `<section class="card">
      <div class="row between"><strong>${esc(links.remarkFor(inbound, client, settings))}</strong>
      <span class="badge ${state === 'active' ? 'ok' : 'bad'}">${esc(state)}</span></div>
      <div class="muted">${esc(inbound.protocol.toUpperCase())} · ${esc(inbound.transport)}${inbound.security !== 'none' ? ' · ' + esc(inbound.security) : ''} · port ${inbound.port}</div>
      <div class="muted">Used ${fmtBytes(cUsed)}${cTotal ? ' of ' + fmtBytes(cTotal) : ' (unlimited)'} · ↑ ${fmtBytes(client.up)} ↓ ${fmtBytes(client.down)}</div>
      <div class="muted">${client.expiry_ms ? 'Expires ' + new Date(client.expiry_ms).toISOString().slice(0, 10) : 'No expiry date'}</div>
      ${link ? `<div class="linkbox"><code>${esc(link)}</code></div>
      <div class="row"><button class="btn" data-copy="${esc(link)}">Copy config link</button>
      <button class="btn ghost" data-qr="${esc(link)}">QR code</button></div>
      <div class="qrwrap" hidden><canvas></canvas></div>` : '<div class="muted">No share link for this protocol.</div>'}
    </section>`;
  }).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(settings.sub_profile_title || 'Today Sign')} — Subscription</title>
<link rel="stylesheet" href="/style.css"></head>
<body class="info-body"><main class="info-wrap">
<header class="info-head"><div class="globe" aria-hidden="true"></div>
<div><h1>${esc(settings.sub_profile_title || 'Today Sign')}</h1>
<p class="muted">Your subscription</p>
<span class="badge ${anyActive ? 'ok' : 'bad'}">${anyActive ? 'Active' : 'Inactive / expired'}</span></div></header>
<section class="card">
  <div class="row between"><span>Traffic used</span><strong>${fmtBytes(used)}${info.total ? ' / ' + fmtBytes(info.total) : ' / unlimited'}</strong></div>
  ${info.total ? `<div class="bar"><i style="width:${pct}%"></i></div><div class="muted">${pct}% used · ${fmtBytes(Math.max(0, info.total - used))} remaining</div>` : ''}
  <div class="row between"><span>Upload / Download</span><span>↑ ${fmtBytes(info.upload)} · ↓ ${fmtBytes(info.download)}</span></div>
  <div class="row between"><span>Expiry</span><span>${info.expire ? new Date(info.expire * 1000).toISOString().slice(0, 10) + ` (${daysLeft} days left)` : 'No expiry'}</span></div>
  <div class="linkbox"><code>${esc(subUrl)}</code></div>
  <div class="row"><button class="btn" data-copy="${esc(subUrl)}">Copy subscription link</button>
  <button class="btn ghost" data-qr="${esc(subUrl)}">Subscription QR</button></div>
  <div class="qrwrap" hidden><canvas></canvas></div>
  <p class="muted small">Import the subscription link into Today Sign VPN or v2rayNG (Android), Streisand / V2Box (iOS), or Clash/Mihomo. Apps fetching this same link automatically receive the config list; this page is shown only to browsers.</p>
</section>
${cards}
<footer class="muted small center">Today Sign Panel · Earth texture: NASA Blue Marble (public domain)</footer>
</main>
<script src="/qr.js"></script>
<script>
document.querySelectorAll('[data-copy]').forEach(function(b){b.addEventListener('click',function(){
  navigator.clipboard.writeText(b.getAttribute('data-copy')).then(function(){b.textContent='Copied ✓';setTimeout(function(){b.textContent='Copy';},1500);});
});});
document.querySelectorAll('[data-qr]').forEach(function(b){b.addEventListener('click',function(){
  var wrap=b.closest('section').querySelector('.qrwrap'); wrap.hidden=!wrap.hidden;
  if(!wrap.hidden) window.TodaySignQR.drawQr(wrap.querySelector('canvas'), b.getAttribute('data-qr'));
});});
</script></body></html>`;
}

// ---------- API ----------
const SETTING_KEYS = ['panel_port','panel_host','base_path','panel_cert_file','panel_key_file','server_address',
  'sub_enabled','sub_port','sub_path','sub_domain','sub_profile_title','sub_update_interval_hours',
  'sub_remark_template','sub_info_page','sub_json_enabled','sub_clash_enabled','xray_bin','xray_api_port',
  'xray_auto_start','ip_limit_enforce','tg_token','tg_chat_id','tg_notify_login','tg_notify_expiry',
  'tg_notify_traffic','tg_notify_xray','discord_webhook','xray_template','xray_outbounds','xray_routing'];
function maskedSettings() {
  const s = getSettings();
  const out = { ...s, tg_token_set: !!s.tg_token, discord_webhook_set: !!s.discord_webhook };
  out.tg_token = s.tg_token ? '********' : '';
  out.discord_webhook = s.discord_webhook ? '********' : '';
  out._panel_port_live = PANEL_PORT; out._base_path_live = BASE_PATH; out._sub_port_live = SUB_PORT;
  out._default_template = JSON.stringify(DEFAULT_TEMPLATE, null, 2);
  return out;
}

async function handleApi(req, res, parts, url) {
  const method = req.method;
  const route = parts.join('/');
  const settings = getSettings();

  // public
  if (route === 'status' && method === 'GET') {
    const count = db.get('SELECT COUNT(*) AS c FROM admins').c;
    return sendJson(res, 200, { ok: true, needsSetup: count === 0, app: 'Today Sign Panel', basePath: BASE_PATH });
  }
  if (route === 'setup' && method === 'POST') {
    const count = db.get('SELECT COUNT(*) AS c FROM admins').c;
    if (count > 0) throw new HttpError(400, 'Panel is already set up. Log in instead.');
    const body = await readJson(req);
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (username.length < 3) throw new HttpError(400, 'Username must be at least 3 characters');
    if (password.length < 10) throw new HttpError(400, 'Password must be at least 10 characters');
    db.run('INSERT INTO admins(username,pass_hash,role,must_change,created_at) VALUES(?,?,?,?,?)',
      username, hashPassword(password), 'super', 0, now());
    log('First admin created: ' + username);
    return sendJson(res, 200, { ok: true });
  }
  if (route === 'login' && method === 'POST') {
    const body = await readJson(req);
    const username = String(body.username || '').trim();
    const key = checkLoginRate(clientIp(req), username);
    const admin = db.get('SELECT * FROM admins WHERE username=?', username);
    if (!admin || !verifyPassword(String(body.password || ''), admin.pass_hash)) {
      recordLoginFail(key);
      throw new HttpError(401, 'Wrong username or password');
    }
    if (admin.totp_enabled) {
      if (!body.totp) return sendJson(res, 200, { ok: false, needTotp: true });
      if (!verifyTotp(admin.totp_secret, body.totp)) { recordLoginFail(key); throw new HttpError(401, 'Wrong 2FA code'); }
    }
    loginAttempts.delete(key);
    const token = uid(32);
    db.run('INSERT INTO sessions(token,admin_id,expires_at,created_at) VALUES(?,?,?,?)', token, admin.id, now() + 7 * 24 * 3600 * 1000, now());
    setSessionCookie(req, res, token);
    log('Login: ' + username + ' from ' + clientIp(req));
    notify.notify(settings, 'login', `Admin "${username}" logged in from ${clientIp(req)}.`, log);
    return sendJson(res, 200, { ok: true, username, role: admin.role, mustChange: !!admin.must_change });
  }

  const admin = requireAuth(req);
  if (method !== 'GET' && !admin.viaToken && req.headers['x-panel-request'] !== '1') {
    throw new HttpError(403, 'Missing X-Panel-Request header (CSRF guard)');
  }
  if (admin.must_change && !['me', 'me/password', 'logout'].includes(route)) {
    throw new HttpError(403, 'You must change your password first');
  }

  if (route === 'logout' && method === 'POST') {
    const token = parseCookies(req).ts_session;
    if (token) db.run('DELETE FROM sessions WHERE token=?', token);
    clearSessionCookie(req, res);
    return sendJson(res, 200, { ok: true });
  }
  if (route === 'me' && method === 'GET') {
    return sendJson(res, 200, { username: admin.username, role: admin.role, mustChange: !!admin.must_change, totpEnabled: !!admin.totp_enabled });
  }
  if (route === 'me/password' && method === 'POST') {
    const body = await readJson(req);
    const row = db.get('SELECT * FROM admins WHERE id=?', admin.id);
    if (!row) throw new HttpError(400, 'API tokens cannot change passwords');
    if (!verifyPassword(String(body.current || ''), row.pass_hash)) throw new HttpError(401, 'Current password is wrong');
    if (String(body.next || '').length < 10) throw new HttpError(400, 'New password must be at least 10 characters');
    db.run('UPDATE admins SET pass_hash=?, must_change=0 WHERE id=?', hashPassword(body.next), admin.id);
    db.run('DELETE FROM sessions WHERE admin_id=? AND token<>?', admin.id, parseCookies(req).ts_session || '');
    log('Password changed: ' + admin.username);
    return sendJson(res, 200, { ok: true });
  }
  if (route === 'me/username' && method === 'POST') {
    const body = await readJson(req);
    const username = String(body.username || '').trim();
    if (username.length < 3) throw new HttpError(400, 'Username must be at least 3 characters');
    try { db.run('UPDATE admins SET username=? WHERE id=?', username, admin.id); }
    catch { throw new HttpError(400, 'Username already exists'); }
    return sendJson(res, 200, { ok: true, username });
  }
  if (route === 'me/totp/setup' && method === 'POST') {
    const secret = newTotpSecret();
    db.run('UPDATE admins SET totp_secret=? WHERE id=?', secret, admin.id);
    const label = encodeURIComponent('TodaySignPanel:' + admin.username);
    return sendJson(res, 200, { ok: true, secret, otpauth: `otpauth://totp/${label}?secret=${secret}&issuer=TodaySignPanel` });
  }
  if (route === 'me/totp/enable' && method === 'POST') {
    const body = await readJson(req);
    const row = db.get('SELECT * FROM admins WHERE id=?', admin.id);
    if (!row.totp_secret || !verifyTotp(row.totp_secret, body.code)) throw new HttpError(400, 'Wrong 2FA code');
    db.run('UPDATE admins SET totp_enabled=1 WHERE id=?', admin.id);
    return sendJson(res, 200, { ok: true });
  }
  if (route === 'me/totp/disable' && method === 'POST') {
    const body = await readJson(req);
    const row = db.get('SELECT * FROM admins WHERE id=?', admin.id);
    if (!verifyPassword(String(body.password || ''), row.pass_hash)) throw new HttpError(401, 'Password is wrong');
    db.run('UPDATE admins SET totp_enabled=0, totp_secret=? WHERE id=?', '', admin.id);
    return sendJson(res, 200, { ok: true });
  }

  if (route === 'dashboard' && method === 'GET') return sendJson(res, 200, await dashboard());
  if (route === 'online' && method === 'GET') {
    const rows = db.all(`SELECT c.*, i.remark AS inbound_remark, i.protocol FROM clients c JOIN inbounds i ON i.id=c.inbound_id
      WHERE c.last_online_at>? ORDER BY c.last_online_at DESC`, now() - 5 * 60 * 1000);
    return sendJson(res, 200, rows.map((c) => ({
      ...c, ips: db.all('SELECT ip,last_seen FROM client_ips WHERE client_id=? AND last_seen>? ORDER BY last_seen DESC', c.id, now() - 10 * 60 * 1000),
    })));
  }

  // ----- inbounds -----
  if (route === 'inbounds' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').toLowerCase();
    let rows = db.all('SELECT * FROM inbounds ORDER BY id').map(inboundView);
    if (q) rows = rows.filter((i) => JSON.stringify(i).toLowerCase().includes(q));
    return sendJson(res, 200, rows);
  }
  if (route === 'inbounds' && method === 'POST') {
    const v = validateInbound(await readJson(req));
    const r = db.run(`INSERT INTO inbounds(${INBOUND_COLS.join(',')},created_at) VALUES(${INBOUND_COLS.map(() => '?').join(',')},?)`,
      ...INBOUND_COLS.map((c) => v[c]), now());
    regenerate('inbound created');
    return sendJson(res, 200, inboundView(db.get('SELECT * FROM inbounds WHERE id=?', Number(r.lastInsertRowid))));
  }
  const inboundMatch = route.match(/^inbounds\/(\d+)(\/.*)?$/);
  if (inboundMatch) {
    const id = int(inboundMatch[1]); const sub = inboundMatch[2] || '';
    const existing = db.get('SELECT * FROM inbounds WHERE id=?', id);
    if (!existing) throw new HttpError(404, 'Inbound not found');
    if (sub === '' && method === 'PUT') {
      const v = validateInbound(await readJson(req), existing);
      db.run(`UPDATE inbounds SET ${INBOUND_COLS.map((c) => c + '=?').join(',')} WHERE id=?`, ...INBOUND_COLS.map((c) => v[c]), id);
      regenerate('inbound updated');
      return sendJson(res, 200, inboundView(db.get('SELECT * FROM inbounds WHERE id=?', id)));
    }
    if (sub === '' && method === 'DELETE') {
      db.run('DELETE FROM clients WHERE inbound_id=?', id);
      db.run('DELETE FROM inbounds WHERE id=?', id);
      regenerate('inbound deleted');
      return sendJson(res, 200, { ok: true });
    }
    if (sub === '/toggle' && method === 'POST') {
      db.run('UPDATE inbounds SET enabled=? WHERE id=?', existing.enabled ? 0 : 1, id);
      regenerate('inbound toggled');
      return sendJson(res, 200, inboundView(db.get('SELECT * FROM inbounds WHERE id=?', id)));
    }
    if (sub === '/clone' && method === 'POST') {
      const body = await readJson(req).catch(() => ({}));
      const v = validateInbound({ ...existing, remark: existing.remark + ' (copy)', port: int(body.port, existing.port + 1) });
      const r = db.run(`INSERT INTO inbounds(${INBOUND_COLS.join(',')},created_at) VALUES(${INBOUND_COLS.map(() => '?').join(',')},?)`,
        ...INBOUND_COLS.map((c) => v[c]), now());
      const newId = Number(r.lastInsertRowid);
      if (body.withClients) {
        for (const c of db.all('SELECT * FROM clients WHERE inbound_id=?', id)) {
          db.run(`INSERT INTO clients(${CLIENT_COLS.join(',')},created_at,last_reset_at) VALUES(${CLIENT_COLS.map(() => '?').join(',')},?,?)`,
            ...CLIENT_COLS.map((col) => col === 'inbound_id' ? newId : c[col]), now(), now());
        }
      }
      regenerate('inbound cloned');
      return sendJson(res, 200, inboundView(db.get('SELECT * FROM inbounds WHERE id=?', newId)));
    }
    if (sub === '/reset-traffic' && method === 'POST') {
      db.run('UPDATE inbounds SET up=0, down=0 WHERE id=?', id);
      db.run('UPDATE clients SET up=0, down=0, notified_80=0, last_reset_at=? WHERE inbound_id=?', now(), id);
      tickEnforcement();
      regenerate('inbound traffic reset');
      return sendJson(res, 200, { ok: true });
    }
    if (sub === '/fallback-preset' && method === 'POST') {
      // Single-port preset: this inbound (e.g. VLESS/Trojan on 443 with TLS)
      // falls back by HTTP path to the panel + subscription on their local port.
      const body = await readJson(req).catch(() => ({}));
      const panelDest = '127.0.0.1:' + PANEL_PORT;
      const subPath = '/' + (settings.sub_path || 'sub').replace(/^\/+|\/+$/g, '');
      const fallbacks = [
        { path: subPath, dest: panelDest, xver: 1 },
        ...(BASE_PATH ? [{ path: BASE_PATH, dest: panelDest, xver: 1 }] : []),
        ...(body.decoyDest ? [{ dest: String(body.decoyDest), xver: 0 }] : []),
      ];
      db.run('UPDATE inbounds SET fallbacks=? WHERE id=?', JSON.stringify(fallbacks), id);
      regenerate('fallback preset');
      return sendJson(res, 200, { ok: true, fallbacks, note: BASE_PATH ? '' : 'Set a secret panel base path in Settings first, otherwise the panel itself cannot be reached through fallbacks (only /sub can).' });
    }
  }

  // ----- clients -----
  if (route === 'clients' && method === 'GET') {
    const inboundId = int(url.searchParams.get('inbound_id'), 0);
    const q = (url.searchParams.get('q') || '').toLowerCase();
    let rows = inboundId
      ? db.all('SELECT * FROM clients WHERE inbound_id=? ORDER BY id', inboundId)
      : db.all('SELECT * FROM clients ORDER BY id');
    let views = rows.map((c) => clientView(c, db.get('SELECT * FROM inbounds WHERE id=?', c.inbound_id), settings, req));
    if (q) views = views.filter((c) => (c.email + ' ' + c.sub_id).toLowerCase().includes(q));
    return sendJson(res, 200, views);
  }
  if (route === 'clients' && method === 'POST') {
    const body = await readJson(req);
    const inbound = db.get('SELECT * FROM inbounds WHERE id=?', int(body.inbound_id));
    if (!inbound) throw new HttpError(400, 'Inbound not found');
    const v = validateClient(body, inbound);
    let r;
    try {
      r = db.run(`INSERT INTO clients(${CLIENT_COLS.join(',')},created_at,last_reset_at) VALUES(${CLIENT_COLS.map(() => '?').join(',')},?,?)`,
        ...CLIENT_COLS.map((c) => v[c]), now(), now());
    } catch (e) { throw new HttpError(400, 'A client with this email already exists in this inbound'); }
    regenerate('client created');
    const c = db.get('SELECT * FROM clients WHERE id=?', Number(r.lastInsertRowid));
    return sendJson(res, 200, clientView(c, inbound, settings, req));
  }
  if (route === 'clients/bulk-create' && method === 'POST') {
    const body = await readJson(req);
    const inbound = db.get('SELECT * FROM inbounds WHERE id=?', int(body.inbound_id));
    if (!inbound) throw new HttpError(400, 'Inbound not found');
    const count = Math.min(200, Math.max(1, int(body.count, 1)));
    const prefix = String(body.prefix || 'user').replace(/[^\w.@+-]/g, '') || 'user';
    const start = int(body.start, 1);
    const sharedSub = bool(body.shared_sub_id) ? uid(8) : '';
    let created = 0; const skipped = [];
    for (let i = 0; i < count; i++) {
      const email = prefix + (start + i);
      try {
        const v = validateClient({ ...body, email, uuid: '', password: '', sub_id: sharedSub || uid(8), wg_private_key: '', wg_public_key: '', wg_allowed_ips: '' }, inbound);
        db.run(`INSERT INTO clients(${CLIENT_COLS.join(',')},created_at,last_reset_at) VALUES(${CLIENT_COLS.map(() => '?').join(',')},?,?)`,
          ...CLIENT_COLS.map((c) => v[c]), now(), now());
        created++;
      } catch { skipped.push(email); }
    }
    regenerate('bulk clients created');
    return sendJson(res, 200, { ok: true, created, skipped });
  }
  if (route === 'clients/bulk' && method === 'POST') {
    const body = await readJson(req);
    const ids = (Array.isArray(body.ids) ? body.ids : []).map((x) => int(x)).filter(Boolean);
    if (!ids.length) throw new HttpError(400, 'No clients selected');
    const marks = ids.map(() => '?').join(',');
    const action = String(body.action || '');
    if (action === 'delete') db.run(`DELETE FROM clients WHERE id IN (${marks})`, ...ids);
    else if (action === 'enable') db.run(`UPDATE clients SET enabled=1 WHERE id IN (${marks})`, ...ids);
    else if (action === 'disable') db.run(`UPDATE clients SET enabled=0 WHERE id IN (${marks})`, ...ids);
    else if (action === 'reset-traffic') db.run(`UPDATE clients SET up=0, down=0, notified_80=0, last_reset_at=? WHERE id IN (${marks})`, now(), ...ids);
    else if (action === 'extend-expiry') {
      const days = int(body.days, 30);
      for (const id of ids) {
        const c = db.get('SELECT * FROM clients WHERE id=?', id);
        if (c) db.run('UPDATE clients SET expiry_ms=? WHERE id=?', Math.max(c.expiry_ms, now()) + days * 86400000, id);
      }
    } else if (action === 'add-traffic') {
      db.run(`UPDATE clients SET traffic_limit_gb = CASE WHEN traffic_limit_gb>0 THEN traffic_limit_gb+? ELSE traffic_limit_gb END WHERE id IN (${marks})`, num(body.gb, 0), ...ids);
    } else throw new HttpError(400, 'Unknown bulk action');
    tickEnforcement();
    regenerate('bulk client action ' + action);
    return sendJson(res, 200, { ok: true, count: ids.length });
  }
  if (route === 'clients/delete-depleted' && method === 'POST') {
    const rows = db.all('SELECT c.*, i.enabled AS inbound_enabled FROM clients c JOIN inbounds i ON i.id=c.inbound_id');
    const dead = rows.filter((c) => {
      const state = links.clientState(c, { enabled: c.inbound_enabled });
      return state === 'expired' || state === 'traffic-exhausted';
    });
    for (const c of dead) db.run('DELETE FROM clients WHERE id=?', c.id);
    regenerate('depleted clients deleted');
    return sendJson(res, 200, { ok: true, deleted: dead.length });
  }
  const clientMatch = route.match(/^clients\/(\d+)(\/.*)?$/);
  if (clientMatch) {
    const id = int(clientMatch[1]); const sub = clientMatch[2] || '';
    const existing = db.get('SELECT * FROM clients WHERE id=?', id);
    if (!existing) throw new HttpError(404, 'Client not found');
    const inbound = db.get('SELECT * FROM inbounds WHERE id=?', existing.inbound_id);
    if (sub === '' && method === 'PUT') {
      const body = await readJson(req);
      const targetInbound = body.inbound_id && int(body.inbound_id) !== existing.inbound_id
        ? db.get('SELECT * FROM inbounds WHERE id=?', int(body.inbound_id)) : inbound;
      if (!targetInbound) throw new HttpError(400, 'Target inbound not found');
      const v = validateClient(body, targetInbound, existing);
      try {
        db.run(`UPDATE clients SET ${CLIENT_COLS.map((c) => c + '=?').join(',')} WHERE id=?`, ...CLIENT_COLS.map((c) => v[c]), id);
      } catch { throw new HttpError(400, 'A client with this email already exists in this inbound'); }
      if (body.up !== undefined || body.down !== undefined) {
        db.run('UPDATE clients SET up=?, down=? WHERE id=?', int(body.up, existing.up), int(body.down, existing.down), id);
      }
      tickEnforcement();
      regenerate('client updated');
      return sendJson(res, 200, clientView(db.get('SELECT * FROM clients WHERE id=?', id), targetInbound, settings, req));
    }
    if (sub === '' && method === 'DELETE') {
      db.run('DELETE FROM clients WHERE id=?', id);
      regenerate('client deleted');
      return sendJson(res, 200, { ok: true });
    }
    if (sub === '/toggle' && method === 'POST') {
      db.run('UPDATE clients SET enabled=? WHERE id=?', existing.enabled ? 0 : 1, id);
      regenerate('client toggled');
      return sendJson(res, 200, clientView(db.get('SELECT * FROM clients WHERE id=?', id), inbound, settings, req));
    }
    if (sub === '/reset-traffic' && method === 'POST') {
      db.run('UPDATE clients SET up=0, down=0, notified_80=0, last_reset_at=? WHERE id=?', now(), id);
      tickEnforcement();
      regenerate('client traffic reset');
      return sendJson(res, 200, clientView(db.get('SELECT * FROM clients WHERE id=?', id), inbound, settings, req));
    }
    if (sub === '/link' && method === 'GET') {
      return sendJson(res, 200, {
        link: links.shareLink(inbound, existing, settings, req.headers.host),
        sub_link: links.subscriptionUrl(existing.sub_id, settings, req),
      });
    }
    if (sub === '/ips' && method === 'GET') {
      return sendJson(res, 200, db.all('SELECT ip,last_seen FROM client_ips WHERE client_id=? ORDER BY last_seen DESC LIMIT 100', id));
    }
  }

  // ----- key generators -----
  if (route === 'reality/keypair' && method === 'POST') return sendJson(res, 200, { ...x25519Keypair('base64url'), shortId: shortId() });
  if (route === 'wireguard/keypair' && method === 'POST') return sendJson(res, 200, x25519Keypair('base64'));
  if (route === 'random' && method === 'GET') {
    return sendJson(res, 200, { uuid: uuid(), password: randPassword(18), subId: uid(8), port: 10000 + Math.floor(Math.random() * 50000) });
  }

  // ----- xray -----
  if (route === 'xray/status' && method === 'GET') {
    return sendJson(res, 200, { ...xray.status(), version: await xray.version() });
  }
  if (route === 'xray/config' && method === 'GET') {
    let config;
    try { config = buildConfig(db, settings, DATA_DIR); }
    catch (e) { throw new HttpError(400, 'Invalid template JSON: ' + e.message); }
    return sendJson(res, 200, config);
  }
  if (route === 'xray/restart' && method === 'POST') {
    const r = regenerate('manual restart');
    if (!r.ok) throw new HttpError(400, r.error);
    clearTimeout(regenTimer);
    const result = await xray.restart();
    return sendJson(res, 200, { ok: result.ok, message: result.message, status: xray.status() });
  }
  if (route === 'xray/start' && method === 'POST') {
    regenerate('manual start'); clearTimeout(regenTimer);
    const result = await xray.start();
    return sendJson(res, 200, { ok: result.ok, message: result.message, status: xray.status() });
  }
  if (route === 'xray/stop' && method === 'POST') {
    const result = await xray.stop();
    return sendJson(res, 200, { ok: result.ok, message: result.message, status: xray.status() });
  }
  if (route === 'xray/test-config' && method === 'POST') {
    const r = regenerate('config test');
    if (!r.ok) throw new HttpError(400, r.error);
    clearTimeout(regenTimer);
    const test = await xray.testConfig(xray.configFile);
    return sendJson(res, 200, test);
  }
  if (route === 'xray/geo-update' && method === 'POST') {
    const binDir = xray.bin().includes('/') ? path.dirname(xray.bin()) : DATA_DIR;
    const files = [
      ['geoip.dat', 'https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download/geoip.dat'],
      ['geosite.dat', 'https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download/geosite.dat'],
    ];
    const done = [];
    for (const [name, fileUrl] of files) {
      const resp = await fetch(fileUrl, { signal: AbortSignal.timeout(60000) });
      if (!resp.ok) throw new HttpError(502, `Download of ${name} failed: HTTP ${resp.status}`);
      const buf = Buffer.from(await resp.arrayBuffer());
      fs.writeFileSync(path.join(binDir, name), buf);
      done.push(name + ' (' + fmtBytes(buf.length) + ')');
    }
    log('Geo files updated: ' + done.join(', '));
    return sendJson(res, 200, { ok: true, files: done, dir: binDir });
  }

  // ----- settings -----
  if (route === 'settings' && method === 'GET') return sendJson(res, 200, maskedSettings());
  if (route === 'settings' && method === 'PUT') {
    const body = await readJson(req);
    for (const key of SETTING_KEYS) {
      if (body[key] === undefined) continue;
      let value = String(body[key]);
      if ((key === 'tg_token' || key === 'discord_webhook') && value === '********') continue;
      if (key === 'xray_template' || key === 'xray_outbounds' || key === 'xray_routing') {
        if (value.trim()) {
          try { JSON.parse(value); } catch (e) { throw new HttpError(400, `Invalid JSON in ${key}: ${e.message}`); }
        }
      }
      if (key === 'base_path') value = normalizeBase(value);
      if (key === 'sub_path') value = value.replace(/^\/+|\/+$/g, '') || 'sub';
      db.setSetting(key, value);
    }
    const r = regenerate('settings changed');
    log('Settings updated by ' + admin.username);
    return sendJson(res, 200, { ok: true, configOk: r.ok, configError: r.error || '', restartRequired: 'Panel port / base path / panel SSL / sub port changes apply after a panel restart.' });
  }
  if (route === 'settings/telegram/test' && method === 'POST') {
    const body = await readJson(req).catch(() => ({}));
    const testSettings = { ...settings };
    if (body.tg_token && body.tg_token !== '********') testSettings.tg_token = body.tg_token;
    if (body.tg_chat_id) testSettings.tg_chat_id = body.tg_chat_id;
    const r = await notify.sendTelegram(testSettings, '✅ Today Sign Panel test message. Telegram notifications are working.');
    if (!r.ok) throw new HttpError(400, 'Telegram test failed: ' + r.error);
    return sendJson(res, 200, { ok: true });
  }
  if (route === 'panel/restart' && method === 'POST') {
    requireSuper(admin);
    sendJson(res, 200, { ok: true, message: 'Panel restarting (needs systemd Restart=always or a process manager to come back).' });
    log('Panel restart requested by ' + admin.username);
    setTimeout(async () => { await xray.stop().catch(() => {}); process.exit(0); }, 400);
    return;
  }

  // ----- admins (multi-admin) -----
  if (route === 'admins' && method === 'GET') {
    requireSuper(admin);
    return sendJson(res, 200, db.all('SELECT id,username,role,must_change,totp_enabled,created_at FROM admins ORDER BY id'));
  }
  if (route === 'admins' && method === 'POST') {
    requireSuper(admin);
    const body = await readJson(req);
    const username = String(body.username || '').trim();
    if (username.length < 3) throw new HttpError(400, 'Username must be at least 3 characters');
    if (String(body.password || '').length < 10) throw new HttpError(400, 'Password must be at least 10 characters');
    const role = body.role === 'super' ? 'super' : 'admin';
    try {
      db.run('INSERT INTO admins(username,pass_hash,role,must_change,created_at) VALUES(?,?,?,?,?)',
        username, hashPassword(body.password), role, bool(body.must_change) ? 1 : 0, now());
    } catch { throw new HttpError(400, 'Username already exists'); }
    return sendJson(res, 200, { ok: true });
  }
  const adminMatch = route.match(/^admins\/(\d+)$/);
  if (adminMatch && method === 'DELETE') {
    requireSuper(admin);
    const id = int(adminMatch[1]);
    if (id === admin.id) throw new HttpError(400, 'You cannot delete yourself');
    const target = db.get('SELECT * FROM admins WHERE id=?', id);
    if (!target) throw new HttpError(404, 'Admin not found');
    if (target.role === 'super' && db.get("SELECT COUNT(*) AS c FROM admins WHERE role='super'").c <= 1) {
      throw new HttpError(400, 'Cannot delete the last super admin');
    }
    db.run('DELETE FROM sessions WHERE admin_id=?', id);
    db.run('DELETE FROM admins WHERE id=?', id);
    return sendJson(res, 200, { ok: true });
  }
  if (adminMatch && method === 'PUT') {
    requireSuper(admin);
    const id = int(adminMatch[1]);
    const body = await readJson(req);
    if (body.role) db.run('UPDATE admins SET role=? WHERE id=?', body.role === 'super' ? 'super' : 'admin', id);
    if (body.password) {
      if (String(body.password).length < 10) throw new HttpError(400, 'Password must be at least 10 characters');
      db.run('UPDATE admins SET pass_hash=?, must_change=? WHERE id=?', hashPassword(body.password), bool(body.must_change) ? 1 : 0, id);
      db.run('DELETE FROM sessions WHERE admin_id=?', id);
    }
    return sendJson(res, 200, { ok: true });
  }

  // ----- API tokens -----
  if (route === 'api-tokens' && method === 'GET') {
    requireSuper(admin);
    return sendJson(res, 200, db.all('SELECT id,name,created_at,last_used_at,expires_at FROM api_tokens ORDER BY id'));
  }
  if (route === 'api-tokens' && method === 'POST') {
    requireSuper(admin);
    const body = await readJson(req);
    const token = 'ts_' + uid(24);
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const expires = int(body.expires_days, 0) > 0 ? now() + int(body.expires_days) * 86400000 : 0;
    db.run('INSERT INTO api_tokens(name,token_hash,created_at,expires_at) VALUES(?,?,?,?)',
      String(body.name || 'token').slice(0, 60), hash, now(), expires);
    return sendJson(res, 200, { ok: true, token, note: 'Copy this token now; it is shown only once. Use: Authorization: Bearer <token>' });
  }
  const tokenMatch = route.match(/^api-tokens\/(\d+)$/);
  if (tokenMatch && method === 'DELETE') {
    requireSuper(admin);
    db.run('DELETE FROM api_tokens WHERE id=?', int(tokenMatch[1]));
    return sendJson(res, 200, { ok: true });
  }

  // ----- backup / restore / logs -----
  if (route === 'backup' && method === 'GET') {
    requireSuper(admin);
    const tmp = path.join(DATA_DIR, 'backup-' + uid(4) + '.db');
    db.db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const buf = fs.readFileSync(tmp);
    fs.unlinkSync(tmp);
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename="todaysign-panel-backup-${new Date().toISOString().slice(0, 10)}.db"`,
    });
    return res.end(buf);
  }
  if (route === 'backup/telegram' && method === 'POST') {
    requireSuper(admin);
    const tmp = path.join(DATA_DIR, 'backup-' + uid(4) + '.db');
    db.db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const buf = fs.readFileSync(tmp);
    fs.unlinkSync(tmp);
    const r = await notify.sendTelegramDocument(settings,
      `todaysign-panel-backup-${new Date().toISOString().slice(0, 10)}.db`, buf, 'Today Sign Panel database backup');
    if (!r.ok) throw new HttpError(400, 'Telegram backup failed: ' + r.error);
    return sendJson(res, 200, { ok: true });
  }
  if (route === 'restore' && method === 'POST') {
    requireSuper(admin);
    const buf = await readBody(req, 64 * 1024 * 1024);
    if (buf.length < 100 || buf.subarray(0, 15).toString() !== 'SQLite format 3') {
      throw new HttpError(400, 'Uploaded file is not a SQLite database backup');
    }
    const tmp = path.join(DATA_DIR, 'restore-check.db');
    fs.writeFileSync(tmp, buf);
    try {
      const { DatabaseSync } = require('node:sqlite');
      const check = new DatabaseSync(tmp, { readOnly: true });
      const tables = check.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
      check.close();
      for (const t of ['admins', 'inbounds', 'clients', 'settings']) {
        if (!tables.includes(t)) throw new Error('missing table ' + t);
      }
    } catch (e) {
      fs.unlinkSync(tmp);
      throw new HttpError(400, 'Backup file is not a valid Today Sign Panel database: ' + e.message);
    }
    const safety = path.join(DATA_DIR, 'pre-restore-' + new Date().toISOString().replace(/[:.]/g, '-') + '.db');
    db.db.exec(`VACUUM INTO '${safety.replace(/'/g, "''")}'`);
    db.close();
    for (const suffix of ['-wal', '-shm']) { try { fs.unlinkSync(db.file + suffix); } catch {} }
    fs.renameSync(tmp, db.file);
    db.open();
    regenerate('database restored');
    log('Database restored by ' + admin.username + ' (safety copy: ' + path.basename(safety) + ')');
    return sendJson(res, 200, { ok: true, message: 'Database restored. Log in again if your session was replaced.' });
  }
  if (route === 'logs' && method === 'GET') {
    const type = url.searchParams.get('type') || 'panel';
    const tail = Math.min(1000, int(url.searchParams.get('lines'), 200));
    let lines = [];
    if (type === 'panel') lines = logRing.slice(-tail);
    else {
      const file = type === 'access' ? path.join(DATA_DIR, 'access.log') : path.join(DATA_DIR, 'xray-error.log');
      try { lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-tail); } catch { lines = ['(no log file yet)']; }
    }
    return sendJson(res, 200, { lines });
  }

  throw new HttpError(404, 'Unknown API route: ' + method + ' /api/' + route);
}

// ---------- periodic work: stats, online IPs, enforcement ----------
let accessLogOffset = 0;
function parseAccessLog() {
  const file = path.join(DATA_DIR, 'access.log');
  let stat;
  try { stat = fs.statSync(file); } catch { return; }
  if (stat.size < accessLogOffset) accessLogOffset = 0;
  if (stat.size === accessLogOffset) return;
  const fd = fs.openSync(file, 'r');
  const len = Math.min(stat.size - accessLogOffset, 4 * 1024 * 1024);
  const buf = Buffer.alloc(len);
  fs.readSync(fd, buf, 0, len, accessLogOffset);
  fs.closeSync(fd);
  accessLogOffset += len;
  // Xray access log: "... from tcp:1.2.3.4:12345 accepted tcp:host:443 [tag >> direct] email: user1"
  const re = /from (?:tcp:|udp:)?\[?([0-9a-fA-F.:]+?)\]?:\d+ accepted .*?email:\s*(\S+)/g;
  let m;
  const t = now();
  while ((m = re.exec(buf.toString('utf8'))) !== null) {
    const ip = m[1].replace('::ffff:', '');
    const email = m[2];
    const clients = db.all('SELECT id FROM clients WHERE email=?', email);
    for (const c of clients) {
      db.run('INSERT INTO client_ips(client_id,ip,last_seen) VALUES(?,?,?) ON CONFLICT(client_id,ip) DO UPDATE SET last_seen=excluded.last_seen', c.id, ip, t);
      db.run('UPDATE clients SET last_online_at=? WHERE id=?', t, c.id);
    }
  }
  if (stat.size > 20 * 1024 * 1024) {
    try { fs.truncateSync(file, 0); accessLogOffset = 0; } catch {}
  }
}

async function collectStats() {
  const counters = await xray.statsQuery();
  if (!counters) return false;
  let changed = false;
  const t = now();
  for (const c of db.all('SELECT * FROM clients')) {
    const upKey = `user>>>${c.email}>>>traffic>>>uplink`;
    const downKey = `user>>>${c.email}>>>traffic>>>downlink`;
    if (!counters.has(upKey) && !counters.has(downKey)) continue;
    const curUp = counters.get(upKey) || 0;
    const curDown = counters.get(downKey) || 0;
    const dUp = curUp >= c.last_counter_up ? curUp - c.last_counter_up : curUp;
    const dDown = curDown >= c.last_counter_down ? curDown - c.last_counter_down : curDown;
    if (dUp || dDown) {
      db.run('UPDATE clients SET up=up+?, down=down+?, last_counter_up=?, last_counter_down=?, last_online_at=? WHERE id=?',
        dUp, dDown, curUp, curDown, t, c.id);
      changed = true;
    } else if (curUp !== c.last_counter_up || curDown !== c.last_counter_down) {
      db.run('UPDATE clients SET last_counter_up=?, last_counter_down=? WHERE id=?', curUp, curDown, c.id);
    }
  }
  for (const i of db.all('SELECT * FROM inbounds')) {
    const upKey = `inbound>>>inbound-${i.id}>>>traffic>>>uplink`;
    const downKey = `inbound>>>inbound-${i.id}>>>traffic>>>downlink`;
    if (!counters.has(upKey) && !counters.has(downKey)) continue;
    const curUp = counters.get(upKey) || 0;
    const curDown = counters.get(downKey) || 0;
    const dUp = curUp >= i.last_counter_up ? curUp - i.last_counter_up : curUp;
    const dDown = curDown >= i.last_counter_down ? curDown - i.last_counter_down : curDown;
    db.run('UPDATE inbounds SET up=up+?, down=down+?, last_counter_up=?, last_counter_down=? WHERE id=?',
      dUp, dDown, curUp, curDown, i.id);
  }
  return changed;
}

// Returns true when the usable-client set changed (config regen needed).
function tickEnforcement() {
  const settings = getSettings();
  const t = now();
  let changed = false;
  for (const c of db.all('SELECT * FROM clients')) {
    let { up, down, expiry_ms, auto_disabled, disabled_reason, notified_80 } = c;
    // Scheduled traffic reset cycle
    if (c.reset_period_days > 0 && c.last_reset_at > 0 && t - c.last_reset_at >= c.reset_period_days * 86400000) {
      up = 0; down = 0; notified_80 = 0;
      db.run('UPDATE clients SET up=0, down=0, notified_80=0, last_reset_at=? WHERE id=?', t, c.id);
      log(`Traffic auto-reset (cycle): ${c.email}`);
    }
    // Auto-renew on expiry
    if (expiry_ms > 0 && expiry_ms <= t && c.renew_days > 0) {
      expiry_ms = t + c.renew_days * 86400000;
      up = 0; down = 0; notified_80 = 0;
      db.run('UPDATE clients SET expiry_ms=?, up=0, down=0, notified_80=0, last_reset_at=? WHERE id=?', expiry_ms, t, c.id);
      log(`Client auto-renewed +${c.renew_days}d: ${c.email}`);
      notify.notify(settings, 'expiry', `Client "${c.email}" auto-renewed for ${c.renew_days} days.`, log);
    }
    let reason = '';
    if (expiry_ms > 0 && expiry_ms <= t) reason = 'expired';
    else if (c.traffic_limit_gb > 0 && up + down >= c.traffic_limit_gb * GB) reason = 'traffic-exhausted';
    else if (settings.ip_limit_enforce === '1' && c.ip_limit > 0) {
      const ips = db.get('SELECT COUNT(*) AS c FROM client_ips WHERE client_id=? AND last_seen>?', c.id, t - 10 * 60 * 1000).c;
      if (ips > c.ip_limit) reason = 'ip-limit';
    }
    const shouldDisable = reason ? 1 : 0;
    if (shouldDisable !== auto_disabled || (shouldDisable && reason !== disabled_reason)) {
      db.run('UPDATE clients SET auto_disabled=?, disabled_reason=? WHERE id=?', shouldDisable, reason, c.id);
      changed = true;
      if (shouldDisable) {
        log(`Client auto-disabled (${reason}): ${c.email}`);
        notify.notify(settings, reason === 'expired' ? 'expiry' : 'traffic',
          `Client "${c.email}" was disabled: ${reason}. Used ${fmtBytes(up + down)}${c.traffic_limit_gb ? ' / ' + c.traffic_limit_gb + ' GB' : ''}.`, log);
      } else {
        log(`Client re-enabled: ${c.email}`);
      }
    }
    // 80% traffic warning (once per cycle)
    if (c.traffic_limit_gb > 0 && !notified_80 && up + down >= 0.8 * c.traffic_limit_gb * GB && up + down < c.traffic_limit_gb * GB) {
      db.run('UPDATE clients SET notified_80=1 WHERE id=?', c.id);
      notify.notify(settings, 'traffic', `Client "${c.email}" used 80% of traffic (${fmtBytes(up + down)} / ${c.traffic_limit_gb} GB).`, log);
    }
  }
  // Inbound-level expiry / quota: config builder already excludes them;
  // flag change so Xray restarts when an inbound crosses the line.
  for (const i of db.all('SELECT * FROM inbounds WHERE enabled=1')) {
    const dead = (i.expiry_ms > 0 && i.expiry_ms <= t) || (i.total_gb > 0 && i.up + i.down >= i.total_gb * GB);
    if (dead && !i._deadNotified) {
      // persisted via enabled flip would lose admin intent; just regen once per tick is
      // avoided by checking config content hash in regenerate callers. Log only.
      log(`Inbound excluded from config (expired/quota): ${i.remark}`);
    }
  }
  return changed;
}

async function tick() {
  try {
    await collectStats();
    parseAccessLog();
    const changed = tickEnforcement();
    const totals = db.get('SELECT COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down FROM clients');
    db.run('INSERT OR REPLACE INTO traffic_snapshots(ts,total_up,total_down) VALUES(?,?,?)',
      Math.floor(now() / 3600000) * 3600000, totals.up, totals.down);
    db.run('DELETE FROM traffic_snapshots WHERE ts<?', now() - 40 * 24 * 3600 * 1000);
    db.run('DELETE FROM sessions WHERE expires_at<?', now());
    db.run('DELETE FROM client_ips WHERE last_seen<?', now() - 7 * 24 * 3600 * 1000);
    if (changed) regenerate('enforcement');
  } catch (e) { log('Tick error: ' + e.message); }
}

// ---------- static files + router ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
function serveStatic(res, name) {
  const file = path.join(PUBLIC_DIR, name);
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  const ext = path.extname(file);
  if (!MIME[ext]) return false;
  res.writeHead(200, { 'content-type': MIME[ext], 'cache-control': ext === '.jpg' ? 'public, max-age=86400' : 'no-cache' });
  res.end(fs.readFileSync(file));
  return true;
}

async function handle(req, res, { subOnly = false } = {}) {
  const url = new URL(req.url, 'http://localhost');
  let pathname = decodeURIComponent(url.pathname);
  const settings = getSettings();
  const subPath = (settings.sub_path || 'sub').replace(/^\/+|\/+$/g, '');

  try {
    // Subscription routes live at the root of the SAME port as the panel:
    //   /<sub_path>/<subId>        base64 for apps, HTML info page for browsers
    //   /<sub_path>/<subId>/info   always the HTML info page
    //   /info/<subId>              alias of the info page
    const subMatch = pathname.match(new RegExp(`^/${subPath}/([^/]+)(/info)?$`));
    if (subMatch && req.method === 'GET') return handleSubscription(req, res, subMatch[1], url, !!subMatch[2]);
    const infoMatch = pathname.match(/^\/info\/([^/]+)$/);
    if (infoMatch && req.method === 'GET') return handleSubscription(req, res, infoMatch[1], url, true);
    // Public assets needed by the info page (also at root, same port)
    if (req.method === 'GET' && ['/style.css', '/qr.js', '/earth.jpg'].includes(pathname)) {
      if (serveStatic(res, pathname.slice(1))) return;
    }
    if (subOnly) throw new HttpError(404, 'Not found');

    if (BASE_PATH) {
      if (pathname === BASE_PATH) { res.writeHead(302, { location: BASE_PATH + '/' }); return res.end(); }
      if (!pathname.startsWith(BASE_PATH + '/')) throw new HttpError(404, 'Not found');
      pathname = pathname.slice(BASE_PATH.length) || '/';
    }
    if (pathname.startsWith('/api/')) {
      const parts = pathname.slice(5).split('/').filter(Boolean);
      return await handleApi(req, res, parts, url);
    }
    if (req.method === 'GET') {
      if (pathname === '/' || pathname === '/index.html') {
        if (serveStatic(res, 'index.html')) return;
      }
      const name = pathname.slice(1);
      if (/^[\w.-]+$/.test(name) && serveStatic(res, name)) return;
      // SPA fallback
      if (serveStatic(res, 'index.html')) return;
    }
    throw new HttpError(404, 'Not found');
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) log('Error: ' + (e.stack || e.message));
    if (!res.headersSent) {
      if (pathname.startsWith('/api/') || (BASE_PATH && pathname.startsWith(BASE_PATH + '/api/'))) {
        sendJson(res, status, { ok: false, error: e.message });
      } else {
        res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><main class="info-wrap"><section class="card center"><h1>${status}</h1><p>${esc(e.message)}</p></section></main>`);
      }
    } else res.end();
  }
}

function makeServer(handler) {
  const cert = bootSettings.panel_cert_file, key = bootSettings.panel_key_file;
  if (cert && key && fs.existsSync(cert) && fs.existsSync(key)) {
    log('Panel SSL enabled with cert ' + cert);
    return https.createServer({ cert: fs.readFileSync(cert), key: fs.readFileSync(key) }, handler);
  }
  if (cert || key) log('WARNING: panel SSL cert/key set but file missing; starting plain HTTP. Put the panel behind Caddy/Nginx or fix the paths.');
  return http.createServer(handler);
}

const server = makeServer((req, res) => handle(req, res));
server.listen(PANEL_PORT, PANEL_HOST, () => {
  log(`Today Sign Panel listening on ${PANEL_HOST}:${PANEL_PORT}${BASE_PATH || '/'} (panel + subscription on one port; sub path /${(bootSettings.sub_path || 'sub')}/<subId>)`);
  const count = db.get('SELECT COUNT(*) AS c FROM admins').c;
  if (count === 0) log('No admin yet: open the panel in a browser to create the first admin account.');
  regenerate('boot');
});
if (SUB_PORT > 0 && SUB_PORT !== PANEL_PORT) {
  const subServer = makeServer((req, res) => handle(req, res, { subOnly: true }));
  subServer.listen(SUB_PORT, PANEL_HOST, () => log(`Subscription-only server on ${PANEL_HOST}:${SUB_PORT}`));
}
const tickTimer = setInterval(tick, TICK_MS);
tickTimer.unref();
setTimeout(tick, 3000).unref();

process.on('SIGTERM', async () => { log('SIGTERM: shutting down'); await xray.stop().catch(() => {}); process.exit(0); });
process.on('SIGINT', async () => { await xray.stop().catch(() => {}); process.exit(0); });
