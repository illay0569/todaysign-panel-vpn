'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { isUsable } = require('./links');

function parseList(s) { return String(s || '').split(',').map((x) => x.trim()).filter(Boolean); }
function parseFallbacks(inbound) {
  try {
    const arr = JSON.parse(inbound.fallbacks || '[]');
    if (!Array.isArray(arr)) return [];
    return arr.filter((f) => f && f.dest).map((f) => {
      const out = { dest: String(f.dest), xver: Number(f.xver) || 0 };
      if (f.name) out.name = String(f.name);
      if (f.alpn) out.alpn = String(f.alpn);
      if (f.path) out.path = String(f.path);
      return out;
    });
  } catch { return []; }
}

function streamSettings(inbound) {
  const net = inbound.transport || 'tcp';
  const s = { network: net, security: inbound.security || 'none' };
  if (net === 'tcp') s.tcpSettings = { header: { type: 'none' } };
  if (net === 'ws') s.wsSettings = { path: inbound.path || '/', headers: inbound.host ? { Host: inbound.host } : {} };
  if (net === 'httpupgrade') s.httpupgradeSettings = { path: inbound.path || '/', host: inbound.host || '' };
  if (net === 'xhttp') s.xhttpSettings = { path: inbound.path || '/', host: inbound.host || '', mode: inbound.xhttp_mode || 'auto' };
  if (net === 'grpc') s.grpcSettings = { serviceName: inbound.service_name || '' };
  if (net === 'kcp') s.kcpSettings = { header: { type: 'none' } };
  if (s.security === 'tls') {
    s.tlsSettings = {
      serverName: inbound.sni || '',
      alpn: inbound.alpn ? parseList(inbound.alpn) : ['h2', 'http/1.1'],
      certificates: (inbound.cert_file && inbound.key_file)
        ? [{ certificateFile: inbound.cert_file, keyFile: inbound.key_file }] : [],
    };
  }
  if (s.security === 'reality') {
    s.realitySettings = {
      show: false,
      dest: inbound.reality_dest || 'www.microsoft.com:443',
      xver: 0,
      serverNames: parseList(inbound.reality_server_names).length
        ? parseList(inbound.reality_server_names) : [inbound.sni || 'www.microsoft.com'],
      privateKey: inbound.reality_private_key || '',
      shortIds: parseList(inbound.reality_short_ids).length ? parseList(inbound.reality_short_ids) : [''],
    };
  }
  return s;
}

function inboundConfig(inbound, clients) {
  const usable = clients.filter((c) => isUsable(c, inbound));
  const tag = `inbound-${inbound.id}`;
  const base = { tag, listen: inbound.listen || '0.0.0.0', port: inbound.port, protocol: inbound.protocol };
  if (inbound.sniffing && !['wireguard', 'dokodemo-door'].includes(inbound.protocol)) {
    base.sniffing = { enabled: true, destOverride: ['http', 'tls', 'quic'], routeOnly: false };
  }
  const fallbacks = parseFallbacks(inbound);
  switch (inbound.protocol) {
    case 'vless':
      base.settings = {
        clients: usable.map((c) => ({ id: c.uuid, email: c.email, ...(c.flow ? { flow: c.flow } : {}) })),
        decryption: 'none',
        ...(fallbacks.length ? { fallbacks } : {}),
      };
      base.streamSettings = streamSettings(inbound);
      break;
    case 'vmess':
      base.settings = { clients: usable.map((c) => ({ id: c.uuid, email: c.email })) };
      base.streamSettings = streamSettings(inbound);
      break;
    case 'trojan':
      base.settings = {
        clients: usable.map((c) => ({ password: c.password, email: c.email, ...(c.flow ? { flow: c.flow } : {}) })),
        ...(fallbacks.length ? { fallbacks } : {}),
      };
      base.streamSettings = streamSettings(inbound);
      break;
    case 'shadowsocks':
      base.settings = {
        method: inbound.ss_method || 'aes-256-gcm',
        clients: usable.map((c) => ({ password: c.password, email: c.email, method: inbound.ss_method || 'aes-256-gcm' })),
        network: 'tcp,udp',
      };
      break;
    case 'wireguard':
      base.settings = {
        secretKey: inbound.wg_secret_key || '',
        mtu: inbound.wg_mtu || 1420,
        peers: usable.map((c) => ({
          publicKey: c.wg_public_key,
          allowedIPs: parseList(c.wg_allowed_ips).length ? parseList(c.wg_allowed_ips) : ['10.0.0.2/32'],
        })),
      };
      break;
    case 'http':
      base.settings = { accounts: usable.map((c) => ({ user: c.email, pass: c.password })), allowTransparent: false };
      base.streamSettings = streamSettings(inbound);
      break;
    case 'socks':
      base.settings = {
        auth: 'password',
        accounts: usable.map((c) => ({ user: c.email, pass: c.password })),
        udp: true, ip: '127.0.0.1',
      };
      break;
    case 'dokodemo-door':
      base.settings = {
        address: inbound.tunnel_address || '127.0.0.1',
        port: inbound.tunnel_port || 80,
        network: 'tcp,udp', followRedirect: false,
      };
      break;
    default:
      base.settings = {};
  }
  return base;
}

const DEFAULT_TEMPLATE = {
  log: { loglevel: 'warning' },
  dns: { servers: ['1.1.1.1', '8.8.8.8'] },
  outbounds: [
    { tag: 'direct', protocol: 'freedom', settings: {} },
    { tag: 'blocked', protocol: 'blackhole', settings: {} },
  ],
  routing: {
    domainStrategy: 'AsIs',
    rules: [
      { type: 'field', inboundTag: ['api'], outboundTag: 'api' },
      { type: 'field', protocol: ['bittorrent'], outboundTag: 'blocked' },
    ],
  },
  policy: {
    levels: { '0': { statsUserUplink: true, statsUserDownlink: true } },
    system: { statsInboundUplink: true, statsInboundDownlink: true, statsOutboundUplink: true, statsOutboundDownlink: true },
  },
};

function buildConfig(db, settings, dataDir) {
  let template = {};
  if (settings.xray_template && settings.xray_template.trim()) {
    template = JSON.parse(settings.xray_template); // throws on invalid JSON: caller reports
  } else {
    template = JSON.parse(JSON.stringify(DEFAULT_TEMPLATE));
  }
  // Dedicated outbounds / routing editors override the template sections.
  if (settings.xray_outbounds && settings.xray_outbounds.trim()) template.outbounds = JSON.parse(settings.xray_outbounds);
  if (settings.xray_routing && settings.xray_routing.trim()) template.routing = JSON.parse(settings.xray_routing);
  if (!Array.isArray(template.outbounds) || !template.outbounds.length) template.outbounds = DEFAULT_TEMPLATE.outbounds;
  if (!template.routing || typeof template.routing !== 'object') template.routing = DEFAULT_TEMPLATE.routing;
  if (!Array.isArray(template.routing.rules)) template.routing.rules = [];
  if (!template.routing.rules.some((r) => (r.inboundTag || []).includes('api'))) {
    template.routing.rules.unshift({ type: 'field', inboundTag: ['api'], outboundTag: 'api' });
  }
  if (!template.policy) template.policy = DEFAULT_TEMPLATE.policy;
  if (!template.log) template.log = { loglevel: 'warning' };
  template.log.access = path.join(dataDir, 'access.log');
  template.log.error = path.join(dataDir, 'xray-error.log');

  const apiPort = Number(settings.xray_api_port) || 10085;
  template.api = { tag: 'api', services: ['HandlerService', 'StatsService', 'LoggerService'] };
  template.stats = {};

  const inbounds = db.all('SELECT * FROM inbounds WHERE enabled=1 ORDER BY id');
  const generated = [{
    tag: 'api', listen: '127.0.0.1', port: apiPort, protocol: 'dokodemo-door',
    settings: { address: '127.0.0.1' },
  }];
  for (const inbound of inbounds) {
    if (inbound.expiry_ms > 0 && inbound.expiry_ms <= Date.now()) continue;
    if (inbound.total_gb > 0 && (inbound.up + inbound.down) >= inbound.total_gb * 1024 ** 3) continue;
    const clients = db.all('SELECT * FROM clients WHERE inbound_id=? ORDER BY id', inbound.id);
    generated.push(inboundConfig(inbound, clients));
  }
  // Template may carry extra hand-written inbounds; generated ones come first.
  const extra = Array.isArray(template.inbounds) ? template.inbounds : [];
  template.inbounds = [...generated, ...extra];
  return template;
}

class XrayManager {
  constructor({ dataDir, getSettings, log }) {
    this.dataDir = dataDir;
    this.getSettings = getSettings;
    this.log = log;
    this.proc = null;
    this.startedAt = 0;
    this.lastError = '';
    this.versionCache = { bin: '', version: '', at: 0 };
    this.configFile = path.join(dataDir, 'xray.json');
  }
  bin() {
    const s = this.getSettings();
    if (s.xray_bin && s.xray_bin.trim()) return s.xray_bin.trim();
    for (const p of ['/usr/local/bin/xray', '/usr/bin/xray', 'xray']) {
      if (p === 'xray' || fs.existsSync(p)) return p;
    }
    return 'xray';
  }
  binExists() {
    const b = this.bin();
    if (b.includes('/')) return fs.existsSync(b);
    const dirs = (process.env.PATH || '').split(':');
    return dirs.some((d) => fs.existsSync(path.join(d, b)));
  }
  status() {
    return {
      running: !!(this.proc && !this.proc.killed && this.proc.exitCode === null),
      pid: this.proc && this.proc.exitCode === null ? this.proc.pid : null,
      startedAt: this.startedAt || null,
      bin: this.bin(),
      binExists: this.binExists(),
      lastError: this.lastError,
    };
  }
  version() {
    return new Promise((resolve) => {
      const bin = this.bin();
      if (!this.binExists()) return resolve('');
      if (this.versionCache.bin === bin && Date.now() - this.versionCache.at < 60000) return resolve(this.versionCache.version);
      execFile(bin, ['version'], { timeout: 5000 }, (err, stdout) => {
        const v = err ? '' : String(stdout).split('\n')[0].trim();
        this.versionCache = { bin, version: v, at: Date.now() };
        resolve(v);
      });
    });
  }
  testConfig(file) {
    return new Promise((resolve) => {
      if (!this.binExists()) return resolve({ ok: true, skipped: true, output: 'xray binary not found; config not validated by xray' });
      execFile(this.bin(), ['run', '-test', '-config', file], { timeout: 15000 }, (err, stdout, stderr) => {
        resolve({ ok: !err, output: String(stdout || '') + String(stderr || '') });
      });
    });
  }
  writeConfig(config) {
    fs.writeFileSync(this.configFile, JSON.stringify(config, null, 2));
    return this.configFile;
  }
  async start() {
    if (this.status().running) return { ok: true, message: 'already running' };
    if (!this.binExists()) {
      this.lastError = 'xray binary not found at ' + this.bin();
      return { ok: false, message: this.lastError };
    }
    if (!fs.existsSync(this.configFile)) return { ok: false, message: 'no generated config yet' };
    const test = await this.testConfig(this.configFile);
    if (!test.ok) {
      this.lastError = 'xray config test failed: ' + test.output.slice(-500);
      this.log(this.lastError);
      return { ok: false, message: this.lastError };
    }
    const proc = spawn(this.bin(), ['run', '-config', this.configFile], { stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = proc;
    this.startedAt = Date.now();
    const onData = (d) => { for (const line of String(d).split('\n')) if (line.trim()) this.log('[xray] ' + line.trim()); };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('exit', (code, signal) => {
      this.log(`[xray] exited code=${code} signal=${signal || ''}`);
      if (this.proc === proc) { this.proc = null; }
      if (code && code !== 0) this.lastError = 'xray exited with code ' + code;
      if (this.onUnexpectedExit && !this.stopping) this.onUnexpectedExit(code);
      this.stopping = false;
    });
    proc.on('error', (e) => { this.lastError = String(e.message || e); this.log('[xray] ' + this.lastError); });
    this.log('[xray] started pid=' + proc.pid);
    return { ok: true, message: 'started' };
  }
  async stop() {
    if (!this.status().running) return { ok: true, message: 'not running' };
    this.stopping = true;
    const proc = this.proc;
    proc.kill('SIGTERM');
    await new Promise((resolve) => {
      const t = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} resolve(); }, 5000);
      proc.once('exit', () => { clearTimeout(t); resolve(); });
    });
    this.proc = null;
    return { ok: true, message: 'stopped' };
  }
  async restart() {
    await this.stop();
    return this.start();
  }
  // Traffic counters via `xray api statsquery`. Returns Map name->value or null.
  statsQuery() {
    return new Promise((resolve) => {
      if (!this.status().running || !this.binExists()) return resolve(null);
      const s = this.getSettings();
      const server = '127.0.0.1:' + (Number(s.xray_api_port) || 10085);
      execFile(this.bin(), ['api', 'statsquery', '--server=' + server], { timeout: 10000, maxBuffer: 8 * 1024 * 1024 },
        (err, stdout) => {
          if (err) return resolve(null);
          try {
            const data = JSON.parse(stdout);
            const map = new Map();
            for (const st of data.stat || []) map.set(st.name, Number(st.value) || 0);
            resolve(map);
          } catch { resolve(null); }
        });
    });
  }
}

module.exports = { buildConfig, inboundConfig, streamSettings, parseFallbacks, XrayManager, DEFAULT_TEMPLATE };
