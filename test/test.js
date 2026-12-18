'use strict';
/* Automated tests: boots the panel on a throwaway port + temp DB.
   Run: npm test   (no xray binary required; if one is present its config
   test endpoint is exercised too.) */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 18000 + Math.floor(Math.random() * 2000);
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'todaysign-panel-test-'));
let passed = 0, failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log('  ok -', name); }
  else { failed++; console.log('  FAIL -', name, extra); }
}
let cookie = '';
async function req(method, p, body, headers = {}) {
  const res = await fetch(BASE + p, {
    method,
    headers: { 'content-type': 'application/json', 'x-panel-request': '1', cookie, ...headers },
    body: body !== undefined ? (typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)) : undefined,
    redirect: 'manual',
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, text, json };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const env = { ...process.env, PANEL_PORT: String(PORT), PANEL_HOST: '127.0.0.1',
    PANEL_DATA_DIR: dataDir, PANEL_TICK_MS: '400', PANEL_QUIET: '1' };
  let proc = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stderr.on('data', (d) => process.stderr.write('[panel] ' + d));
  try {
    // wait for boot
    for (let i = 0; i < 50; i++) {
      try { const r = await req('GET', '/api/status'); if (r.status === 200) break; } catch {}
      await sleep(200);
    }
    console.log('== setup / login ==');
    let r = await req('GET', '/api/status');
    check('status needsSetup', r.json && r.json.needsSetup === true);
    r = await req('GET', '/');
    check('login page HTML renders', r.status === 200 && r.text.includes('Today Sign Panel'));
    r = await req('GET', '/earth.jpg');
    check('earth.jpg served', r.status === 200 && (r.headers.get('content-type') || '').includes('image/jpeg'));
    r = await req('GET', '/style.css');
    check('style.css has off-white sheet', r.text.includes('#F5F2EC'));
    r = await req('POST', '/api/setup', { username: 'admin', password: 'short' });
    check('setup rejects short password', r.status === 400);
    r = await req('POST', '/api/setup', { username: 'admin', password: 'test-password-123' });
    check('setup creates admin', r.status === 200);
    r = await req('POST', '/api/setup', { username: 'admin2', password: 'test-password-123' });
    check('second setup rejected', r.status === 400);
    r = await req('POST', '/api/login', { username: 'admin', password: 'wrong-password' });
    check('wrong password rejected', r.status === 401);
    r = await req('GET', '/api/dashboard');
    check('dashboard requires auth', r.status === 401);
    r = await req('POST', '/api/login', { username: 'admin', password: 'test-password-123' });
    check('login ok + httpOnly cookie', r.status === 200 && /HttpOnly/i.test(r.headers.get('set-cookie') || ''));
    r = await req('GET', '/api/dashboard');
    check('dashboard data', r.status === 200 && typeof r.json.cpu_percent === 'number' && r.json.panel_port === PORT);
    check('xray status graceful without binary', r.json.xray && typeof r.json.xray.binExists === 'boolean');

    console.log('== settings ==');
    r = await req('PUT', '/api/settings', { server_address: 'vpn.example.com', sub_profile_title: 'Today Sign Test' });
    check('settings saved', r.status === 200);
    r = await req('PUT', '/api/settings', { xray_template: '{not json' });
    check('invalid template JSON rejected', r.status === 400);

    console.log('== inbounds + clients ==');
    const mkInbound = async (body) => (await req('POST', '/api/inbounds', body)).json;
    const vless = await mkInbound({ remark: 'DE Reality', protocol: 'vless', port: 18443, transport: 'tcp', security: 'reality',
      reality_dest: 'www.microsoft.com:443', reality_server_names: 'www.microsoft.com', sni: 'www.microsoft.com' });
    check('vless reality inbound + auto keys', vless.id && vless.reality_private_key && vless.reality_public_key && vless.reality_short_ids);
    const vmess = await mkInbound({ remark: 'VMess WS', protocol: 'vmess', port: 18080, transport: 'ws', security: 'tls', path: '/ws', host: 'cdn.example.com', sni: 'cdn.example.com', cert_file: '/tmp/c.pem', key_file: '/tmp/k.pem' });
    const trojan = await mkInbound({ remark: 'Trojan', protocol: 'trojan', port: 18444, transport: 'tcp', security: 'tls', sni: 'vpn.example.com' });
    const ss = await mkInbound({ remark: 'SS', protocol: 'shadowsocks', port: 18388, ss_method: 'aes-256-gcm' });
    const wg = await mkInbound({ remark: 'WG', protocol: 'wireguard', port: 18520 });
    check('all protocol inbounds created', [vmess, trojan, ss, wg].every((i) => i.id));
    check('wireguard server keys auto-generated', !!wg.wg_secret_key && !!wg.wg_public_key);
    r = await req('POST', '/api/inbounds', { remark: 'dup', protocol: 'vless', port: 18443 });
    check('duplicate port rejected', r.status === 400);

    const mkClient = async (body) => (await req('POST', '/api/clients', body)).json;
    const c1 = await mkClient({ inbound_id: vless.id, email: 'alice', sub_id: 'alice-sub', traffic_limit_gb: 50,
      expiry_ms: Date.now() + 30 * 86400000, flow: 'xtls-rprx-vision' });
    const c2 = await mkClient({ inbound_id: vmess.id, email: 'alice2', sub_id: 'alice-sub' });
    const c3 = await mkClient({ inbound_id: trojan.id, email: 'bob' });
    const c4 = await mkClient({ inbound_id: ss.id, email: 'carol' });
    const c5 = await mkClient({ inbound_id: wg.id, email: 'dave' });
    check('clients created with auto uuid/password/sub', c1.uuid && c3.password && c3.sub_id && c5.wg_private_key && c5.wg_allowed_ips);
    r = await req('POST', '/api/clients', { inbound_id: vless.id, email: 'alice' });
    check('duplicate client email rejected', r.status === 400);

    console.log('== share links ==');
    check('vless link format', c1.link.startsWith('vless://' + c1.uuid + '@vpn.example.com:18443') &&
      c1.link.includes('security=reality') && c1.link.includes('pbk=') && c1.link.includes('flow=xtls-rprx-vision') && c1.link.includes('#DE%20Reality-alice'), c1.link);
    const vmessObj = JSON.parse(Buffer.from(c2.link.slice(8), 'base64').toString());
    check('vmess link format', vmessObj.add === 'vpn.example.com' && vmessObj.net === 'ws' && vmessObj.tls === 'tls' && vmessObj.id === c2.uuid);
    check('trojan link format', c3.link.startsWith('trojan://') && c3.link.includes('@vpn.example.com:18444'));
    check('ss link format', c4.link.startsWith('ss://') && Buffer.from(c4.link.slice(5).split('@')[0], 'base64url').toString().startsWith('aes-256-gcm:'));
    check('wireguard link format', c5.link.startsWith('wireguard://') && c5.link.includes('publickey='));

    console.log('== subscription endpoint ==');
    r = await req('GET', '/sub/alice-sub', undefined, { 'user-agent': 'v2rayNG/1.8', accept: '*/*' });
    const decoded = Buffer.from(r.text, 'base64').toString();
    check('app UA gets base64 with both configs', decoded.split('\n').length === 2 && decoded.includes('vless://') && decoded.includes('vmess://'));
    const userinfo = r.headers.get('subscription-userinfo') || '';
    check('subscription-userinfo header', /upload=0; download=0; total=0; expire=\d+/.test(userinfo), userinfo);
    check('profile-title header', (r.headers.get('profile-title') || '').startsWith('base64:'));
    check('profile-update-interval header', !!r.headers.get('profile-update-interval'));
    r = await req('GET', '/sub/alice-sub', undefined, { 'user-agent': 'Mozilla/5.0 (iPhone; Safari)', accept: 'text/html,application/xhtml+xml' });
    check('browser gets HTML info page on same URL', r.text.includes('Your subscription') && r.text.includes('Traffic used') && r.text.includes('Copy subscription link') && r.text.includes('globe'));
    check('info page shows config links + QR buttons', r.text.includes('vless://') && r.text.includes('data-qr'));
    r = await req('GET', '/sub/alice-sub/info', undefined, { 'user-agent': 'v2rayNG' });
    check('/sub/<id>/info always HTML', r.text.includes('Your subscription'));
    r = await req('GET', '/info/alice-sub');
    check('/info/<id> alias HTML', r.text.includes('Your subscription'));
    r = await req('GET', '/sub/alice-sub?format=raw', undefined, { accept: 'text/html' });
    check('?format=raw forces base64 for browsers', !r.text.includes('<html') && Buffer.from(r.text, 'base64').toString().includes('vless://'));
    r = await req('GET', '/sub/alice-sub?format=json');
    check('JSON subscription format', Array.isArray(r.json) && r.json[0].outbounds[0].protocol === 'vless');
    r = await req('GET', '/sub/alice-sub', undefined, { 'user-agent': 'clash-meta/1.0' });
    check('Clash UA gets YAML', r.text.includes('proxies:') && r.text.includes('type: vless') && r.text.includes('reality-opts'));
    r = await req('GET', '/sub/does-not-exist', undefined, { 'user-agent': 'v2rayNG' });
    check('unknown sub 404', r.status === 404);

    console.log('== xray config generation ==');
    r = await req('GET', '/api/xray/config');
    const cfg = r.json;
    check('config JSON valid + api inbound + stats', cfg.api && cfg.stats && cfg.inbounds[0].tag === 'api');
    const vlessIn = cfg.inbounds.find((i) => i.protocol === 'vless');
    check('vless inbound in config with client + reality', vlessIn.settings.clients[0].email === 'alice' &&
      vlessIn.streamSettings.security === 'reality' && !!vlessIn.streamSettings.realitySettings.privateKey);
    check('policy stats enabled', cfg.policy.levels['0'].statsUserUplink === true);
    check('outbounds + routing present', cfg.outbounds.some((o) => o.tag === 'direct') && cfg.routing.rules.length >= 1);
    check('xray.json written to data dir', fs.existsSync(path.join(dataDir, 'xray.json')));
    r = await req('POST', '/api/xray/test-config');
    check('config test endpoint (skips cleanly without xray binary)', r.status === 200 && (r.json.ok === true || r.json.skipped === true), JSON.stringify(r.json));

    console.log('== single-port fallback preset ==');
    r = await req('POST', `/api/inbounds/${vless.id}/fallback-preset`, {});
    check('fallback preset applied', r.status === 200 && r.json.fallbacks.some((f) => f.path === '/sub' && f.dest === '127.0.0.1:' + PORT));
    r = await req('GET', '/api/xray/config');
    const vlessIn2 = r.json.inbounds.find((i) => i.protocol === 'vless');
    check('fallbacks in generated config', Array.isArray(vlessIn2.settings.fallbacks) && vlessIn2.settings.fallbacks.length >= 1);

    console.log('== bulk + clone + search ==');
    r = await req('POST', '/api/clients/bulk-create', { inbound_id: ss.id, count: 5, prefix: 'bulk', traffic_limit_gb: 10 });
    check('bulk create 5 clients', r.json.created === 5);
    r = await req('GET', '/api/clients?q=bulk3');
    check('client search', r.json.length === 1 && r.json[0].email === 'bulk3');
    const bulkIds = (await req('GET', '/api/clients?inbound_id=' + ss.id)).json.filter((c) => c.email.startsWith('bulk')).map((c) => c.id);
    r = await req('POST', '/api/clients/bulk', { ids: bulkIds, action: 'extend-expiry', days: 30 });
    check('bulk extend expiry', r.status === 200);
    r = await req('POST', `/api/inbounds/${ss.id}/clone`, { port: 18389, withClients: false });
    check('inbound clone', r.status === 200 && r.json.port === 18389);
    const cloneId = r.json.id;
    r = await req('DELETE', `/api/inbounds/${cloneId}`);
    check('inbound delete', r.status === 200);

    console.log('== expiry / traffic enforcement ==');
    const expired = await mkClient({ inbound_id: vless.id, email: 'expired-user', sub_id: 'expired-sub', expiry_ms: Date.now() - 1000 });
    await sleep(1000); // tick 400ms
    r = await req('GET', '/api/clients?q=expired-user');
    check('expired client auto-disabled by tick', r.json[0].auto_disabled === 1 && r.json[0].state === 'expired', JSON.stringify(r.json[0]));
    r = await req('GET', '/sub/expired-sub', undefined, { 'user-agent': 'v2rayNG' });
    check('expired client excluded from subscription', Buffer.from(r.text, 'base64').toString().trim() === '');
    r = await req('GET', '/sub/expired-sub/info');
    check('info page shows inactive for expired', r.text.includes('Inactive'));
    const heavy = await mkClient({ inbound_id: vless.id, email: 'heavy', traffic_limit_gb: 1 });
    r = await req('PUT', `/api/clients/${heavy.id}`, { ...heavy, down: 2 * 1024 ** 3 });
    await sleep(1000);
    r = await req('GET', '/api/clients?q=heavy');
    check('over-traffic client auto-disabled', r.json[0].auto_disabled === 1 && r.json[0].state === 'traffic-exhausted');
    r = await req('POST', `/api/clients/${heavy.id}/reset-traffic`);
    await sleep(600);
    r = await req('GET', '/api/clients?q=heavy');
    check('reset traffic re-enables client', r.json[0].auto_disabled === 0 && r.json[0].state === 'active');
    r = await req('POST', '/api/clients/delete-depleted');
    check('delete depleted removes expired', r.json.deleted >= 1);

    console.log('== QR encoder ==');
    const qr = require('../public/qr.js');
    const matrix = qr.qrMatrix(c1.link);
    check('QR matrix for vless link', matrix.length >= 41 && matrix[0].startsWith('1111111') && matrix.every((row) => row.length === matrix.length));

    console.log('== admins / tokens / 2FA ==');
    r = await req('POST', '/api/admins', { username: 'helper', password: 'helper-password-1', role: 'admin', must_change: 1 });
    check('multi-admin create', r.status === 200);
    r = await req('POST', '/api/api-tokens', { name: 'test-token' });
    const token = r.json.token;
    check('api token issued once', !!token && token.startsWith('ts_'));
    const savedCookie = cookie; cookie = '';
    r = await req('GET', '/api/inbounds', undefined, { authorization: 'Bearer ' + token });
    check('bearer token auth works', r.status === 200 && Array.isArray(r.json));
    cookie = savedCookie;
    r = await req('POST', '/api/me/totp/setup');
    const secret = r.json.secret;
    check('totp secret issued', !!secret && r.json.otpauth.includes('otpauth://'));
    const { totpCode } = require('../lib/auth');
    r = await req('POST', '/api/me/totp/enable', { code: totpCode(secret) });
    check('totp enable with valid code', r.status === 200);
    r = await req('POST', '/api/me/totp/disable', { password: 'test-password-123' });
    check('totp disable', r.status === 200);

    console.log('== backup / restore roundtrip ==');
    const backupRes = await fetch(BASE + '/api/backup', { headers: { cookie } });
    const backupBuf = Buffer.from(await backupRes.arrayBuffer());
    check('backup downloads sqlite file', backupRes.status === 200 && backupBuf.subarray(0, 15).toString() === 'SQLite format 3');
    const before = (await req('GET', '/api/clients')).json.length;
    const extra = await mkClient({ inbound_id: ss.id, email: 'after-backup' });
    check('client added after backup', !!extra.id);
    r = await req('POST', '/api/restore', Buffer.from('not a database at all, definitely not sqlite........'));
    check('invalid restore rejected', r.status === 400);
    r = await req('POST', '/api/restore', backupBuf);
    check('restore ok', r.status === 200, r.text);
    const after = (await req('GET', '/api/clients')).json.length;
    check('restore roundtrip removes post-backup client', after === before, `${before} -> ${after}`);

    console.log('== env-seeded admin (second instance) ==');
    proc.kill('SIGTERM'); await sleep(600);
    const dataDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'todaysign-panel-test2-'));
    cookie = '';
    proc = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'),
      env: { ...env, PANEL_DATA_DIR: dataDir2, PANEL_ADMIN_USER: 'seeded', PANEL_ADMIN_PASS: 'seeded-password-1' },
      stdio: ['ignore', 'pipe', 'pipe'] });
    for (let i = 0; i < 50; i++) {
      try { const rr = await req('GET', '/api/status'); if (rr.status === 200) break; } catch {}
      await sleep(200);
    }
    r = await req('POST', '/api/login', { username: 'seeded', password: 'seeded-password-1' });
    check('env-seeded admin login + mustChange', r.status === 200 && r.json.mustChange === true);
    r = await req('GET', '/api/inbounds');
    check('mustChange blocks other APIs', r.status === 403);
    r = await req('POST', '/api/me/password', { current: 'seeded-password-1', next: 'new-password-456' });
    check('forced password change works', r.status === 200);
    r = await req('GET', '/api/inbounds');
    check('APIs unlocked after password change', r.status === 200);
    fs.rmSync(dataDir2, { recursive: true, force: true });
  } finally {
    try { proc.kill('SIGTERM'); } catch {}
    await sleep(400);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
