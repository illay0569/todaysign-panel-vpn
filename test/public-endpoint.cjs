/* Public address / TLS detection tests (v2.4.0).
   Unit: proxy-header parsing, env/settings/header/learned/default
   precedence. Integration: boots the panel on plain HTTP (internal
   port), simulates a provider HTTPS edge via forwarded headers, and
   asserts subscription links for every emitted protocol use
   TLS + public port + sni/host, that the learned origin persists for
   header-less fetches, that plain HTTP is unchanged, and that the
   Settings override wins over learned but not over env.
   Run: node test/public-endpoint.cjs */
'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

let passed = 0;
const ok = (name, cond) => { assert(cond, name); passed++; console.log('ok -', name); };

const Logger = { info() {}, warn() {}, error() {}, success() {}, step() {} };
const NS = require('../scripts/network-support.cjs')({ axios: {}, Logger });
const cfg = { publicPort: 8080 };

// ---- unit: forwarded header parsing ----
let info = NS.forwardedInfo({ 'x-forwarded-proto': 'https', 'x-forwarded-host': 'todaysign.go.altare.global', host: 'todaysign.go.altare.global:8080' }, cfg);
ok('forwarded https + internal authority port stripped to 443', info.https && info.port === 443 && info.origin === 'https://todaysign.go.altare.global');
info = NS.forwardedInfo({ 'x-forwarded-proto': 'https', 'x-forwarded-host': 'a.example.com', 'x-forwarded-port': '8443', host: 'a.example.com:8080' }, cfg);
ok('x-forwarded-port wins for https', info.port === 8443 && info.origin === 'https://a.example.com:8443');
info = NS.forwardedInfo({ forwarded: 'for=203.0.113.9;proto=https;host="a.example.com:8443"', host: 'internal:8080' }, cfg);
ok('RFC7239 Forwarded proto/host parsed', info.https && info.host === 'a.example.com' && info.port === 8443);
info = NS.forwardedInfo({ 'x-forwarded-ssl': 'on', host: 'a.example.com:8080' }, cfg);
ok('x-forwarded-ssl implies https, internal port stripped', info.https && info.port === 443);
info = NS.forwardedInfo({ 'cf-visitor': '{"scheme":"https"}', host: 'a.example.com' }, cfg);
ok('cf-visitor scheme parsed', info.https && info.origin === 'https://a.example.com');
info = NS.forwardedInfo({ 'x-forwarded-proto': 'http', 'x-forwarded-host': 'plain.example.com:8080', host: 'plain.example.com:8080' }, cfg);
ok('forwarded http keeps public port from forwarded host', info.proto === 'http' && info.port === 8080 && info.origin === 'http://plain.example.com:8080');
info = NS.forwardedInfo({ 'x-forwarded-proto': 'http', 'x-forwarded-host': 'plain.example.com', 'x-forwarded-port': '8080', host: 'plain.example.com:8080' }, cfg);
ok('x-forwarded-port wins for http', info.port === 8080);
info = NS.forwardedInfo({ host: '203.0.113.10:8080' }, cfg);
ok('direct request has no forwarded proto', info.proto === '' && !info.viaProxy);

// ---- unit: address parsing + env ----
ok('bare hostname defaults to https', NS.parsePublicAddress('example.com', cfg) === 'https://example.com');
ok('bare IP defaults to http on panel port', NS.parsePublicAddress('203.0.113.10', cfg) === 'http://203.0.113.10:8080');
ok('host:8080 defaults to http', NS.parsePublicAddress('example.com:8080', cfg) === 'http://example.com:8080');
ok('full https URL kept', NS.parsePublicAddress('https://example.com:8443/base/', cfg) === 'https://example.com:8443/base');
assert.throws(() => NS.parsePublicAddress('https://user:pass@example.com', cfg)); passed++; console.log('ok - credentials in public address rejected');
ok('PUBLIC_URL env', NS.envPublicOrigin({ PUBLIC_URL: 'https://pub.example.com:8443' }, cfg).origin === 'https://pub.example.com:8443');
ok('PUBLIC_HOST+SCHEME+PORT env', NS.envPublicOrigin({ PUBLIC_HOST: 'pub.example.com', PUBLIC_SCHEME: 'https', PUBLIC_PORT: '8443' }, cfg).origin === 'https://pub.example.com:8443');
assert.throws(() => NS.envPublicOrigin({ PUBLIC_SCHEME: 'ftp', PUBLIC_HOST: 'x.example.com' }, cfg)); passed++; console.log('ok - invalid PUBLIC_SCHEME rejected');

// ---- unit: precedence env > settings > header > learned > default ----
const layered = {
  ...cfg,
  envPublicOrigin: 'https://env.example.com',
  settingsPublicOrigin: 'https://settings.example.com:8443',
  headerPublicOrigin: 'https://header.example.com',
  learnedPublicOrigin: 'https://learned.example.com'
};
ok('env beats settings/header/learned', NS.resolvePublic(layered, 'x.example.com').source === 'env');
delete layered.envPublicOrigin;
let r = NS.resolvePublic(layered, 'x.example.com');
ok('settings beats header/learned', r.source === 'settings' && r.port === 8443 && r.tls);
delete layered.settingsPublicOrigin;
ok('header beats learned', NS.resolvePublic(layered, 'x.example.com').source === 'header');
delete layered.headerPublicOrigin;
ok('learned used without headers', NS.resolvePublic(layered, '203.0.113.10').origin === 'https://learned.example.com');
ok('default plain http IP:PORT unchanged', (() => { const d = NS.resolvePublic(cfg, '203.0.113.10'); return d.source === 'default' && d.origin === 'http://203.0.113.10:8080' && !d.tls; })());
ok('PUBLIC_SCHEME/PORT modifiers apply to learned', (() => { const m = NS.resolvePublic({ ...cfg, learnedPublicOrigin: 'http://a.example.com:8080', publicSchemeEnv: 'https', publicPortEnv: 8443 }, ''); return m.origin === 'https://a.example.com:8443' && m.source === 'env'; })());
ok('FORCE_HTTPS upgrades learned http, strips internal port', NS.resolvePublic({ ...cfg, forceHttps: true, learnedPublicOrigin: 'http://a.example.com:8080' }, '').origin === 'https://a.example.com');
ok('linkEndpoint https: host/port/tls/sni from public origin', (() => { const e = NS.linkEndpoint({ ...cfg, learnedPublicOrigin: 'https://todaysign.go.altare.global' }, '203.0.113.10'); return e.host === 'todaysign.go.altare.global' && e.port === 443 && e.tls && e.sni === e.host; })());
ok('linkEndpoint http direct unchanged', (() => { const e = NS.linkEndpoint(cfg, '203.0.113.10'); return e.host === '203.0.113.10' && e.port === 8080 && !e.tls; })());

// ---- integration ----
const PORT = 18098;
const base = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'todaysign-pub-'));
const PROVIDER = 'todaysign.go.altare.global';

function rawGet(pathname, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: pathname, method: 'GET', headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}
const linksOf = body => body.split('\n').map(l => l.trim()).filter(l => /^(vless|vmess|trojan|ss):\/\//.test(l));
function parseLink(link) {
  if (link.startsWith('vmess://')) {
    const v = JSON.parse(Buffer.from(link.slice(8), 'base64').toString('utf8'));
    return { protocol: 'vmess', host: v.add, port: Number(v.port), tls: v.tls === 'tls', sni: v.sni || '', wsHost: v.host || '', alpn: v.alpn || '', type: v.net, encryption: '' };
  }
  const u = new URL(link);
  return {
    protocol: u.protocol.slice(0, -1), host: u.hostname, port: Number(u.port),
    tls: u.searchParams.get('security') === 'tls', sni: u.searchParams.get('sni') || '',
    wsHost: u.searchParams.get('host') || '', alpn: u.searchParams.get('alpn') || '',
    type: u.searchParams.get('type') || '', encryption: u.searchParams.get('encryption') || ''
  };
}

async function main() {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], {
    env: { ...process.env, PORT: String(PORT), todaysign_DATA_DIR: dataDir, todaysign_UPDATE_REPO: 'off' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  try {
    let up = false;
    for (let i = 0; i < 180 && !up; i++) {
      try { const res = await fetch(base + '/healthz'); up = res.status === 200; } catch {}
      if (!up) await new Promise(r2 => setTimeout(r2, 1000));
    }
    ok('panel boots on plain HTTP internal port', up);

    const setup = await fetch(base + '/todaysign/login', {
      method: 'POST', redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'password=public-test-pass&confirm=public-test-pass',
    });
    const cookie = (setup.headers.get('set-cookie') || '').split(';')[0];
    const auth = { Cookie: cookie };
    const health = await (await fetch(base + '/health', { headers: auth })).json();
    const subPath = new URL(health.subscriptionUrl, base).pathname;
    ok('shared subscription path available', subPath.startsWith('/sub/'));

    // 1) Plain HTTP forwarded: unchanged behaviour + VLESS Encryption.
    let res = await rawGet(subPath + '?format=raw', {
      host: 'plain.example.com:' + PORT,
      'x-forwarded-proto': 'http', 'x-forwarded-host': 'plain.example.com:' + PORT
    });
    let nodes = linksOf(res.body).map(parseLink);
    ok('http: links generated for plain host', nodes.length >= 4);
    ok('http: all links plain on panel port', nodes.every(n => !n.tls && n.port === PORT && n.host === 'plain.example.com'));
    ok('http: plain VLESS carries VLESS Encryption', nodes.filter(n => n.protocol === 'vless').every(n => n.encryption.startsWith('mlkem768x25519plus.')));
    ok('http: trojan/vmess/ss present', ['trojan', 'vmess', 'ss'].every(p => nodes.some(n => n.protocol === p)));

    // 2) Provider HTTPS edge, unauthenticated subscription fetch,
    //    authority carries the internal port.
    res = await rawGet(subPath + '?format=raw', {
      host: PROVIDER + ':' + PORT,
      'x-forwarded-proto': 'https', 'x-forwarded-host': PROVIDER
    });
    nodes = linksOf(res.body).map(parseLink);
    ok('https edge: links generated', nodes.length >= 4);
    ok('https edge: every link TLS + 443 + provider host', nodes.every(n => n.tls && n.port === 443 && n.host === PROVIDER));
    ok('https edge: sni and host header are provider host', nodes.every(n => n.sni === PROVIDER && n.wsHost === PROVIDER));
    ok('https edge: vless/vmess/trojan consistent, grpc/ss hidden', ['vless', 'vmess', 'trojan'].every(p => nodes.some(n => n.protocol === p)) && !nodes.some(n => n.type === 'grpc' || n.protocol === 'ss'));
    ok('https edge: TLS VLESS encryption=none', nodes.filter(n => n.protocol === 'vless').every(n => n.encryption === 'none'));
    ok('https edge: alpn http/1.1 for ws/httpupgrade, h2 for xhttp', nodes.every(n => n.type === 'xhttp' ? n.alpn === 'h2' : n.alpn === 'http/1.1'));
    ok('https edge: Profile-Web-Page-Url is https provider URL', String(res.headers['profile-web-page-url'] || '').startsWith('https://' + PROVIDER + '/sub/'));

    // 3) Learned: header-less fetch still TLS (the reported bug).
    res = await rawGet(subPath + '?format=raw', { host: '127.0.0.1:' + PORT });
    nodes = linksOf(res.body).map(parseLink);
    ok('learned: header-less subscription still TLS 443 provider host', nodes.length >= 4 && nodes.every(n => n.tls && n.port === 443 && n.host === PROVIDER));
    const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'));
    ok('learned origin persisted in state', state.publicOrigin === 'https://' + PROVIDER && state.publicHost === PROVIDER);

    // 4) Spoof guard: unauthenticated different forwarded host cannot replace learned.
    res = await rawGet(subPath + '?format=raw', {
      host: 'evil.example.com:' + PORT,
      'x-forwarded-proto': 'https', 'x-forwarded-host': 'evil.example.com'
    });
    nodes = linksOf(res.body).map(parseLink);
    ok('spoof guard: learned provider host kept', nodes.every(n => n.host === PROVIDER));

    // 5) Forwarded header with custom TLS port (same host refresh), then back to 443.
    res = await rawGet(subPath + '?format=raw', {
      host: PROVIDER + ':' + PORT,
      forwarded: 'for=203.0.113.9;proto=https;host="' + PROVIDER + ':8443"'
    });
    nodes = linksOf(res.body).map(parseLink);
    ok('Forwarded host:8443 -> links on 8443 TLS', nodes.every(n => n.tls && n.port === 8443 && n.host === PROVIDER));
    res = await rawGet(subPath + '?format=raw', {
      host: PROVIDER + ':' + PORT,
      'x-forwarded-proto': 'https', 'x-forwarded-host': PROVIDER, 'x-forwarded-port': '443'
    });
    nodes = linksOf(res.body).map(parseLink);
    ok('x-forwarded-port 443 restores 443', nodes.every(n => n.port === 443));

    // 6) Overview/health + info page show detected https endpoint.
    const health2 = await (await fetch(base + '/health', { headers: { ...auth, 'x-forwarded-proto': 'https', 'x-forwarded-host': PROVIDER, host: PROVIDER + ':' + PORT } })).json();
    ok('health publicEndpoint https/provider/source', health2.publicEndpoint?.url === 'https://' + PROVIDER && health2.publicEndpoint?.port === 443 && ['header', 'learned'].includes(health2.publicEndpoint?.source));
    ok('health subscriptionUrl https', health2.subscriptionUrl.startsWith('https://' + PROVIDER + '/sub/'));
    const infoRes = await rawGet(subPath + '?format=info', { host: '127.0.0.1:' + PORT });
    ok('subscription info/QR url https', JSON.parse(infoRes.body).url.startsWith('https://' + PROVIDER + '/sub/'));

    // 7) Clash + sing-box formats carry TLS too.
    const clash = await rawGet(subPath + '?format=clash', { host: '127.0.0.1:' + PORT });
    ok('clash: tls true + 443 + sni/servername provider', clash.body.includes('tls: true') && clash.body.includes('port: 443') && clash.body.includes(PROVIDER));
    const singbox = await rawGet(subPath + '?format=singbox', { host: '127.0.0.1:' + PORT });
    const sb = JSON.parse(singbox.body);
    const sbTls = (sb.outbounds || []).filter(o => o.tls);
    ok('sing-box: tls enabled + server_name provider + 443', sbTls.length > 0 && sbTls.every(o => o.tls.enabled && o.tls.server_name === PROVIDER && o.server_port === 443));

    // 8) Settings override beats learned; clearing restores learned.
    const setAddress = async address => {
      const r3 = await fetch(base + '/todaysign/api/settings/public-address', {
        method: 'POST', headers: { ...auth, 'Content-Type': 'application/json', 'X-todaysign-Req': '1' },
        body: JSON.stringify({ address })
      });
      return { status: r3.status, body: await r3.json() };
    };
    let set = await setAddress('https://settings.example.com:8443');
    ok('settings override saved + source=settings', set.status === 200 && set.body.detected?.source === 'settings' && set.body.detected?.url === 'https://settings.example.com:8443');
    res = await rawGet(subPath + '?format=raw', { host: '127.0.0.1:' + PORT });
    nodes = linksOf(res.body).map(parseLink);
    ok('settings override drives links', nodes.every(n => n.tls && n.port === 8443 && n.host === 'settings.example.com' && n.sni === 'settings.example.com'));
    set = await setAddress('not a valid address!!');
    ok('invalid settings address rejected', set.status === 400);
    set = await setAddress('');
    ok('settings override cleared', set.status === 200 && set.body.address === '');
    res = await rawGet(subPath + '?format=raw', { host: '127.0.0.1:' + PORT });
    nodes = linksOf(res.body).map(parseLink);
    ok('after clear, learned provider address back', nodes.every(n => n.tls && n.port === 443 && n.host === PROVIDER));

    console.log(`\n${passed} public-endpoint checks passed`);
  } catch (e) {
    console.error('PUBLIC-ENDPOINT FAILED:', e.message);
    console.error('--- server log tail ---\n' + log.slice(-3000));
    process.exitCode = 1;
  } finally {
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 3000).unref();
  }
}
main().then(envMain);

// Env precedence integration: PUBLIC_URL beats Settings + headers.
async function envMain() {
  const EPORT = 18099;
  const ebase = `http://127.0.0.1:${EPORT}`;
  const edir = fs.mkdtempSync(path.join(os.tmpdir(), 'todaysign-pubenv-'));
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], {
    env: { ...process.env, PORT: String(EPORT), todaysign_DATA_DIR: edir, todaysign_UPDATE_REPO: 'off', PUBLIC_URL: 'https://env.example.com:8443' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  try {
    let up = false;
    for (let i = 0; i < 180 && !up; i++) {
      try { const res = await fetch(ebase + '/healthz'); up = res.status === 200; } catch {}
      if (!up) await new Promise(r2 => setTimeout(r2, 1000));
    }
    ok('env panel boots', up);
    const setup = await fetch(ebase + '/todaysign/login', {
      method: 'POST', redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'password=public-test-pass&confirm=public-test-pass',
    });
    const cookie = (setup.headers.get('set-cookie') || '').split(';')[0];
    const auth = { Cookie: cookie };
    const health = await (await fetch(ebase + '/health', { headers: auth })).json();
    ok('PUBLIC_URL detected as env source', health.publicEndpoint?.source === 'env' && health.publicEndpoint?.url === 'https://env.example.com:8443' && health.publicAddressEnvForced === true);
    ok('PUBLIC_URL subscription https', health.subscriptionUrl.startsWith('https://env.example.com:8443/sub/'));
    const set = await (await fetch(ebase + '/todaysign/api/settings/public-address', {
      method: 'POST', headers: { ...auth, 'Content-Type': 'application/json', 'X-todaysign-Req': '1' },
      body: JSON.stringify({ address: 'https://settings.example.com' })
    })).json();
    ok('settings saved but env still wins', set.address === 'https://settings.example.com' && set.detected?.source === 'env' && set.envForced === true);
    const subPath = new URL(health.subscriptionUrl, ebase).pathname;
    const body = await (await fetch(ebase + subPath + '?format=raw')).text();
    const nodes = linksOf(body).map(parseLink);
    ok('env links TLS env host:8443', nodes.length >= 4 && nodes.every(n => n.tls && n.port === 8443 && n.host === 'env.example.com' && n.sni === 'env.example.com'));
    console.log(`\n${passed} public-endpoint checks passed (incl. env boot)`);
  } catch (e) {
    console.error('PUBLIC-ENDPOINT ENV FAILED:', e.message);
    console.error('--- server log tail ---\n' + log.slice(-3000));
    process.exitCode = 1;
  } finally {
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 3000).unref();
  }
}
