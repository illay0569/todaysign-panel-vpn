/* VLESS Encryption regression tests.
   Unit: link/clash/sing-box generation, keypair helpers, decryptor config,
   Xray fragment export. E2E (when todaysign_TEST_XRAY and
   todaysign_TEST_SINGBOX point at real binaries): Xray client with
   encryption over plain WS -> gateway -> Xray decryptor -> gateway
   re-entry -> sing-box VLESS inbound -> HTTP target; plain client too.
   Run: node test/vless-encryption.cjs */
'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const Logger = { info() {}, warn() {}, error() {}, success() {}, step() {} };
const TransportSupport = require('../scripts/transport-support.cjs')({ Logger });
const ConfigStudio = require('../scripts/config-studio.cjs')({ LinkGenerator: class {}, TransportSupport, Logger });
const createTunnelGateway = require('../scripts/tunnel-gateway.cjs');
const createTrafficMeter = require('../scripts/traffic-meter.cjs');

let passed = 0;
const ok = (name, cond) => { assert(cond, name); passed++; console.log('ok -', name); };

const pair = TransportSupport.generateVlessEncPair();
ok('generated pair is a valid mlkem768x25519plus pair', TransportSupport.validVlessEncPair(pair.decryption, pair.encryption));
const sample = 'Authentication: X25519, not Post-Quantum\n"decryption": "' + pair.decryption + '"\n"encryption": "' + pair.encryption + '"\n\nAuthentication: ML-KEM-768, Post-Quantum\n"decryption": "mlkem768x25519plus.native.600s.' + 'A'.repeat(86) + '"\n"encryption": "mlkem768x25519plus.native.0rtt.' + 'B'.repeat(1579) + '"\n';
const parsed = TransportSupport.parseVlessEncOutput(sample);
ok('vlessenc output parses to the X25519-auth pair', parsed && parsed.decryption === pair.decryption && parsed.encryption === pair.encryption);
ok('mismatched pair rejected', !TransportSupport.validVlessEncPair(pair.decryption, 'none'));

function fakeGenerator({ edgeTls = false, encryption = true, active = true } = {}) {
  const enable = {};
  for (const [, , , flag] of TransportSupport.variants) enable[flag] = true;
  return {
    config: { enable, transportState: { grpc: 1, xhttp: 1 }, vlessEncryption: encryption, vlessEncryptionActive: active },
    state: { uuid: '11111111-2222-4333-8444-555555555555', shadowsocksPassword: 'ss-pass', vlessEncryption: pair.encryption, vlessDecryption: pair.decryption },
    host: '203.0.113.10', port: 8080, edgeTls, insecure: !edgeTls,
    tlsOpt: { sni: 'example.com', wsHost: 'example.com', fp: 'chrome', alpn: ['http/1.1'] },
    wsPath: '/Telegram=@TodaysignVPN', grpcService: 'Telegram=@TodaysignVPN', customWsHost: '',
    _sbTls() { return { enabled: true, server_name: 'example.com' }; },
    _clashTls(obj, key = 'servername') { obj.tls = true; obj[key] = 'example.com'; return obj; }
  };
}

const plainNodes = TransportSupport.nodes(fakeGenerator());
const plainVless = plainNodes.filter(n => n.protocol === 'vless');
ok('plain VLESS variants generated', plainVless.length >= 4);
ok('plain VLESS links carry encryption=<client string>', plainVless.every(n => n.uri.includes('encryption=' + pair.encryption) && n.vlessEncryption));
ok('plain VLESS clash proxies carry encryption field', plainVless.filter(n => n.clash).every(n => n.clash.encryption === pair.encryption));
ok('sing-box outbounds stay plain (no encryption support there)', plainVless.filter(n => n.singboxOutbound).every(n => !('encryption' in n.singboxOutbound[0])));

const offNodes = TransportSupport.nodes(fakeGenerator({ encryption: false })).filter(n => n.protocol === 'vless');
ok('toggle off: links back to encryption=none', offNodes.every(n => n.uri.includes('encryption=none') && !n.vlessEncryption));
const inactiveNodes = TransportSupport.nodes(fakeGenerator({ active: false })).filter(n => n.protocol === 'vless');
ok('decryptor inactive: plain links served (no broken encrypted links)', inactiveNodes.every(n => n.uri.includes('encryption=none')));

const tlsNodes = TransportSupport.nodes(fakeGenerator({ edgeTls: true })).filter(n => n.protocol === 'vless');
ok('TLS VLESS variants keep encryption=none', tlsNodes.length > 0 && tlsNodes.every(n => n.tls && n.uri.includes('encryption=none')));

const fragment = ConfigStudio.fragmentProfile(plainVless[0].uri, 'test');
ok('Xray fragment export preserves encryption', fragment.outbounds[0].settings.vnext[0].users[0].encryption === pair.encryption);
const outbound = ConfigStudio.fromUri(plainVless[0].uri, 'test');
ok('Xray outbound export preserves encryption', outbound.settings.vnext[0].users[0].encryption === pair.encryption);

// Decryptor config shape
{
  const config = { paths: { dataDir: os.tmpdir(), xrayBin: 'xray' }, vlessEncryption: true,
    userManager: { loadError: null, users: [
      { id: 'user-1', uuid: '22222222-2222-4333-8444-555555555555', archivedAt: null, protocols: ['vless'] },
      { id: 'user-2', uuid: '33333333-2222-4333-8444-555555555555', archivedAt: Date.now(), protocols: ['vless'] },
      { id: 'user-3', uuid: '44444444-2222-4333-8444-555555555555', archivedAt: null, protocols: ['vmess'] }
    ] } };
  const stateManager = { state: { uuid: '11111111-2222-4333-8444-555555555555', vlessDecryption: pair.decryption } };
  const decryptor = new TransportSupport.VlessDecryptor(config, { ports: {} }, stateManager);
  const cfg = decryptor.buildConfig(20001, 20002);
  ok('decryptor inbound has decryption', cfg.inbounds[0].settings.decryption === pair.decryption);
  ok('decryptor clients: shared + active vless users only', cfg.inbounds[0].settings.clients.length === 2);
  ok('decryptor routes per user back to gateway', cfg.routing.rules.length === 2 && cfg.outbounds[0].settings.vnext[0].port === 20002 && cfg.outbounds[0].settings.vnext[0].users[0].encryption === 'none');
}

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer(); s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const waitPort = async (port, timeout = 15000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const ready = await new Promise(resolve => {
      const s = net.connect(port, '127.0.0.1');
      const done = v => { s.destroy(); resolve(v); };
      s.setTimeout(300, () => done(false)); s.once('connect', () => done(true)); s.once('error', () => done(false));
    });
    if (ready) return true;
    await new Promise(r => setTimeout(r, 100));
  }
  return false;
};
// Minimal SOCKS5 client: CONNECT to 127.0.0.1:port, then HTTP GET.
function socksGet(socksPort, targetPort) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(socksPort, '127.0.0.1');
    const timer = setTimeout(() => { sock.destroy(); reject(new Error('socks timeout')); }, 15000);
    let stage = 0, buf = Buffer.alloc(0);
    sock.on('error', e => { clearTimeout(timer); reject(e); });
    sock.on('connect', () => sock.write(Buffer.from([5, 1, 0])));
    sock.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      if (stage === 0 && buf.length >= 2) {
        stage = 1; buf = buf.subarray(2);
        const req = Buffer.alloc(10);
        req[0] = 5; req[1] = 1; req[2] = 0; req[3] = 1;
        req[4] = 127; req[5] = 0; req[6] = 0; req[7] = 1;
        req.writeUInt16BE(targetPort, 8);
        sock.write(req);
      } else if (stage === 1 && buf.length >= 10) {
        if (buf[1] !== 0) { clearTimeout(timer); sock.destroy(); return reject(new Error('socks connect refused: ' + buf[1])); }
        stage = 2; buf = buf.subarray(10);
        sock.write('GET / HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n');
      } else if (stage === 2 && buf.includes('vless-encryption-e2e-ok')) {
        clearTimeout(timer); sock.destroy(); resolve(buf.toString());
      }
    });
  });
}

async function e2e() {
  const xrayBin = process.env.todaysign_TEST_XRAY;
  const singboxBin = process.env.todaysign_TEST_SINGBOX;
  if (!xrayBin || !singboxBin) { console.log('skip - e2e (set todaysign_TEST_XRAY and todaysign_TEST_SINGBOX)'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'todaysign-vlessenc-'));
  const children = [];
  const uuid = '11111111-2222-4333-8444-555555555555';
  try {
    const target = http.createServer((req, res) => res.end('vless-encryption-e2e-ok'));
    await new Promise(r => target.listen(0, '127.0.0.1', r));
    const targetPort = target.address().port;

    // sing-box raw VLESS inbound (the panel's existing leg)
    const sbPort = await freePort();
    const sbConfig = path.join(dir, 'sing-box.json');
    fs.writeFileSync(sbConfig, JSON.stringify({
      log: { level: 'error' },
      inbounds: [{ type: 'vless', tag: 'vless-in', listen: '127.0.0.1', listen_port: sbPort, users: [{ uuid, flow: '' }] }],
      outbounds: [{ type: 'direct', tag: 'direct' }], route: { final: 'direct' }
    }));
    children.push(spawn(singboxBin, ['run', '-c', sbConfig], { stdio: 'ignore' }));
    ok('e2e sing-box inbound up', await waitPort(sbPort));

    // gateway + decryptor, as in the panel
    const traffic = createTrafficMeter({ Logger, platformName: () => 'test' });
    traffic.init(dir);
    const config = {
      paths: { dataDir: dir, xrayBin }, vlessEncryption: true, vlessEncryptionActive: false,
      uuid, shadowsocks: { password: 'ss-pass' },
      userManager: { loadError: null, running: true, stopped: false, users: [], connections: new Map(), targets: new Map(),
        stateManager: { state: { uuid, shadowsocksPassword: 'ss-pass' } }, permitted: () => true, retire() {} }
    };
    const TunnelGateway = createTunnelGateway({ TodaysignTraffic: traffic });
    const ports = { vlessWs: sbPort };
    const gateway = new TunnelGateway(config, ports);
    const stateManager = { state: { uuid, vlessDecryption: pair.decryption, vlessEncryption: pair.encryption } };
    const decryptor = new TransportSupport.VlessDecryptor(config, gateway, stateManager);
    ok('e2e decryptor started (inbound decryption accepted by Xray)', await decryptor.start());
    children.push({ kill: () => decryptor.stop() });

    const panel = http.createServer((req, res) => { res.statusCode = 404; res.end(); });
    panel.on('upgrade', (req, socket, head) => gateway.handleUpgrade(req, socket, head));
    await new Promise(r => panel.listen(0, '127.0.0.1', r));
    const panelPort = panel.address().port;
    children.push({ kill: () => panel.close() }, { kill: () => target.close() });

    // gRPC/XHTTP transport bridge (dokodemo) as in the panel
    config.enable = { vlessGrpc: true, vlessXhttp: true };
    config.transportState = { grpc: 0, xhttp: 0 };
    const bridge = new TransportSupport.Bridge(config, gateway);
    ok('e2e transport bridge started', await bridge.start());
    children.push({ kill: () => bridge.stop() });

    const runClient = async (encryption, streamSettings, addressPort) => {
      const socksPort = await freePort();
      const file = path.join(dir, 'client-' + socksPort + '.json');
      fs.writeFileSync(file, JSON.stringify({
        log: { loglevel: 'warning' },
        inbounds: [{ tag: 'socks-in', listen: '127.0.0.1', port: socksPort, protocol: 'socks', settings: { auth: 'noauth', udp: false } }],
        outbounds: [{
          tag: 'proxy', protocol: 'vless',
          settings: { vnext: [{ address: '127.0.0.1', port: addressPort || panelPort, users: [{ id: uuid, encryption, level: 0 }] }] },
          streamSettings: streamSettings || { network: 'ws', security: 'none', wsSettings: { path: '/Telegram=@TodaysignVPN', headers: { Host: '127.0.0.1' } } }
        }]
      }));
      const child = spawn(xrayBin, ['run', '-c', file], { stdio: 'ignore' });
      children.push(child);
      assert(await waitPort(socksPort), 'client socks up');
      return socksGet(socksPort, targetPort);
    };

    const encryptedBody = await runClient(pair.encryption);
    ok('e2e encrypted VLESS over plain WS passes traffic', encryptedBody.includes('vless-encryption-e2e-ok'));
    const plainBody = await runClient('none');
    ok('e2e plain VLESS still accepted (sing-box client compat)', plainBody.includes('vless-encryption-e2e-ok'));
    const huBody = await runClient(pair.encryption, { network: 'httpupgrade', security: 'none', httpupgradeSettings: { path: '/Telegram=@TodaysignVPN', host: '127.0.0.1' } });
    ok('e2e encrypted VLESS over HTTPUpgrade passes traffic', huBody.includes('vless-encryption-e2e-ok'));
    const grpcBody = await runClient(pair.encryption, { network: 'grpc', security: 'none', grpcSettings: { serviceName: 'Telegram=@TodaysignVPN' } }, config.transportState.grpc);
    ok('e2e encrypted VLESS over gRPC passes traffic', grpcBody.includes('vless-encryption-e2e-ok'));
    const xhttpBody = await runClient(pair.encryption, { network: 'xhttp', security: 'none', xhttpSettings: { path: '/Telegram=@TodaysignVPN', mode: 'packet-up' } }, config.transportState.xhttp);
    ok('e2e encrypted VLESS over XHTTP passes traffic', xhttpBody.includes('vless-encryption-e2e-ok'));
    const wrong = TransportSupport.generateVlessEncPair();
    let wrongFailed = false;
    try { await runClient(wrong.encryption); } catch { wrongFailed = true; }
    ok('e2e wrong encryption key is rejected', wrongFailed);
  } finally {
    for (const c of children.reverse()) { try { c.kill(); } catch {} }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

e2e().then(() => { console.log('\nPASS ' + passed + ' checks'); process.exit(0); }).catch(error => { console.error(error); process.exit(1); });
