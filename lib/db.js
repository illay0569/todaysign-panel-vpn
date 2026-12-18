'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'super',
  must_change INTEGER NOT NULL DEFAULT 0,
  totp_secret TEXT NOT NULL DEFAULT '',
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, admin_id INTEGER NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS api_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, token_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL, last_used_at INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS inbounds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  remark TEXT NOT NULL DEFAULT '',
  protocol TEXT NOT NULL DEFAULT 'vless',
  listen TEXT NOT NULL DEFAULT '',
  port INTEGER NOT NULL,
  transport TEXT NOT NULL DEFAULT 'tcp',
  security TEXT NOT NULL DEFAULT 'none',
  sni TEXT NOT NULL DEFAULT '',
  alpn TEXT NOT NULL DEFAULT '',
  fingerprint TEXT NOT NULL DEFAULT 'chrome',
  allow_insecure INTEGER NOT NULL DEFAULT 0,
  path TEXT NOT NULL DEFAULT '/',
  host TEXT NOT NULL DEFAULT '',
  service_name TEXT NOT NULL DEFAULT '',
  xhttp_mode TEXT NOT NULL DEFAULT 'auto',
  reality_dest TEXT NOT NULL DEFAULT '',
  reality_server_names TEXT NOT NULL DEFAULT '',
  reality_private_key TEXT NOT NULL DEFAULT '',
  reality_public_key TEXT NOT NULL DEFAULT '',
  reality_short_ids TEXT NOT NULL DEFAULT '',
  cert_file TEXT NOT NULL DEFAULT '',
  key_file TEXT NOT NULL DEFAULT '',
  ss_method TEXT NOT NULL DEFAULT 'aes-256-gcm',
  wg_secret_key TEXT NOT NULL DEFAULT '',
  wg_public_key TEXT NOT NULL DEFAULT '',
  wg_mtu INTEGER NOT NULL DEFAULT 1420,
  tunnel_address TEXT NOT NULL DEFAULT '',
  tunnel_port INTEGER NOT NULL DEFAULT 0,
  fallbacks TEXT NOT NULL DEFAULT '[]',
  external_address TEXT NOT NULL DEFAULT '',
  external_port INTEGER NOT NULL DEFAULT 0,
  sniffing INTEGER NOT NULL DEFAULT 1,
  total_gb REAL NOT NULL DEFAULT 0,
  expiry_ms INTEGER NOT NULL DEFAULT 0,
  up INTEGER NOT NULL DEFAULT 0,
  down INTEGER NOT NULL DEFAULT 0,
  last_counter_up INTEGER NOT NULL DEFAULT 0,
  last_counter_down INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inbound_id INTEGER NOT NULL REFERENCES inbounds(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  uuid TEXT NOT NULL DEFAULT '',
  password TEXT NOT NULL DEFAULT '',
  flow TEXT NOT NULL DEFAULT '',
  sub_id TEXT NOT NULL DEFAULT '',
  traffic_limit_gb REAL NOT NULL DEFAULT 0,
  expiry_ms INTEGER NOT NULL DEFAULT 0,
  ip_limit INTEGER NOT NULL DEFAULT 0,
  hwid_limit INTEGER NOT NULL DEFAULT 0,
  reset_period_days INTEGER NOT NULL DEFAULT 0,
  renew_days INTEGER NOT NULL DEFAULT 0,
  wg_public_key TEXT NOT NULL DEFAULT '',
  wg_private_key TEXT NOT NULL DEFAULT '',
  wg_allowed_ips TEXT NOT NULL DEFAULT '',
  up INTEGER NOT NULL DEFAULT 0,
  down INTEGER NOT NULL DEFAULT 0,
  last_counter_up INTEGER NOT NULL DEFAULT 0,
  last_counter_down INTEGER NOT NULL DEFAULT 0,
  last_online_at INTEGER NOT NULL DEFAULT 0,
  last_reset_at INTEGER NOT NULL DEFAULT 0,
  notified_80 INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  auto_disabled INTEGER NOT NULL DEFAULT 0,
  disabled_reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT 0,
  UNIQUE(inbound_id, email)
);
CREATE TABLE IF NOT EXISTS client_ips (
  client_id INTEGER NOT NULL, ip TEXT NOT NULL, last_seen INTEGER NOT NULL,
  PRIMARY KEY (client_id, ip)
);
CREATE TABLE IF NOT EXISTS sub_devices (
  sub_id TEXT NOT NULL, hwid TEXT NOT NULL, user_agent TEXT NOT NULL DEFAULT '', last_seen INTEGER NOT NULL,
  PRIMARY KEY (sub_id, hwid)
);
CREATE TABLE IF NOT EXISTS traffic_snapshots (
  ts INTEGER PRIMARY KEY, total_up INTEGER NOT NULL, total_down INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_clients_sub ON clients(sub_id);
CREATE INDEX IF NOT EXISTS idx_clients_inbound ON clients(inbound_id);
`;

const DEFAULT_SETTINGS = {
  panel_port: '2053',
  panel_host: '0.0.0.0',
  base_path: '',
  panel_cert_file: '',
  panel_key_file: '',
  server_address: '',
  sub_enabled: '1',
  sub_port: '0',
  sub_path: 'sub',
  sub_domain: '',
  sub_profile_title: 'Today Sign',
  sub_update_interval_hours: '12',
  sub_remark_template: '{remark}-{email}',
  sub_info_page: '1',
  sub_json_enabled: '1',
  sub_clash_enabled: '1',
  xray_bin: '',
  xray_api_port: '10085',
  xray_auto_start: '1',
  ip_limit_enforce: '0',
  tg_token: '',
  tg_chat_id: '',
  tg_notify_login: '1',
  tg_notify_expiry: '1',
  tg_notify_traffic: '1',
  tg_notify_xray: '1',
  discord_webhook: '',
  xray_template: '',
  xray_outbounds: '',
  xray_routing: '',
};

class DB {
  constructor(dataDir) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'panel.db');
    this.open();
  }
  open() {
    this.db = new DatabaseSync(this.file);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
    this.db.exec(SCHEMA);
    const ins = this.db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)');
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);
  }
  close() { try { this.db.close(); } catch {} }
  reopen() { this.close(); this.open(); }
  all(sql, ...p) { return this.db.prepare(sql).all(...p); }
  get(sql, ...p) { return this.db.prepare(sql).get(...p); }
  run(sql, ...p) { return this.db.prepare(sql).run(...p); }
  setting(key) {
    const r = this.get('SELECT value FROM settings WHERE key=?', key);
    return r ? r.value : (DEFAULT_SETTINGS[key] ?? '');
  }
  setSetting(key, value) {
    this.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value ?? ''));
  }
  allSettings() {
    const out = { ...DEFAULT_SETTINGS };
    for (const r of this.all('SELECT key,value FROM settings')) out[r.key] = r.value;
    return out;
  }
}

module.exports = { DB, DEFAULT_SETTINGS };
