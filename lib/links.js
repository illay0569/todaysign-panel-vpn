'use strict';
const { GB, b64 } = require('./util');

const PROTOCOLS = ['vless', 'vmess', 'trojan', 'shadowsocks', 'wireguard', 'http', 'socks', 'dokodemo-door'];
const TRANSPORTS = ['tcp', 'ws', 'grpc', 'httpupgrade', 'xhttp', 'kcp'];

function remarkFor(inbound, client, settings) {
  const tpl = (settings && settings.sub_remark_template) || '{remark}-{email}';
  return tpl.replaceAll('{remark}', inbound.remark || inbound.protocol)
    .replaceAll('{email}', client.email || '')
    .replaceAll('{protocol}', inbound.protocol)
    .replaceAll('{port}', String(inbound.port));
}
function addressFor(inbound, settings, reqHost) {
  if (inbound.external_address) return inbound.external_address;
  if (settings.server_address) return settings.server_address;
  return (reqHost || '127.0.0.1').split(':')[0];
}
function portFor(inbound) { return inbound.external_port > 0 ? inbound.external_port : inbound.port; }
function hostPort(addr, port) {
  const a = addr.includes(':') && !addr.startsWith('[') ? `[${addr}]` : addr;
  return `${a}:${port}`;
}
function streamParams(inbound, client) {
  const q = new URLSearchParams();
  const net = inbound.transport || 'tcp';
  q.set('type', net === 'tcp' ? 'tcp' : net);
  if (net === 'ws' || net === 'httpupgrade' || net === 'xhttp') {
    q.set('path', inbound.path || '/');
    if (inbound.host) q.set('host', inbound.host);
  }
  if (net === 'grpc') { q.set('serviceName', inbound.service_name || ''); q.set('mode', 'gun'); }
  if (net === 'xhttp' && inbound.xhttp_mode) q.set('mode', inbound.xhttp_mode);
  const sec = inbound.security || 'none';
  q.set('security', sec);
  if (sec === 'tls') {
    if (inbound.sni) q.set('sni', inbound.sni);
    if (inbound.alpn) q.set('alpn', inbound.alpn);
    if (inbound.fingerprint) q.set('fp', inbound.fingerprint);
    if (inbound.allow_insecure) q.set('allowInsecure', '1');
  }
  if (sec === 'reality') {
    if (inbound.sni) q.set('sni', inbound.sni);
    else if (inbound.reality_server_names) q.set('sni', inbound.reality_server_names.split(',')[0].trim());
    if (inbound.reality_public_key) q.set('pbk', inbound.reality_public_key);
    const sid = (inbound.reality_short_ids || '').split(',').map((s) => s.trim()).filter(Boolean)[0];
    if (sid) q.set('sid', sid);
    q.set('fp', inbound.fingerprint || 'chrome');
    q.set('spx', '/');
  }
  if (client && client.flow) q.set('flow', client.flow);
  return q;
}

function shareLink(inbound, client, settings, reqHost) {
  const addr = addressFor(inbound, settings, reqHost);
  const port = portFor(inbound);
  const remark = encodeURIComponent(remarkFor(inbound, client, settings));
  const hp = hostPort(addr, port);
  switch (inbound.protocol) {
    case 'vless': {
      const q = streamParams(inbound, client);
      q.set('encryption', 'none');
      return `vless://${client.uuid}@${hp}?${q.toString()}#${remark}`;
    }
    case 'vmess': {
      const net = inbound.transport || 'tcp';
      const obj = {
        v: '2', ps: remarkFor(inbound, client, settings), add: addr, port: String(port),
        id: client.uuid, aid: '0', scy: 'auto', net,
        type: 'none',
        host: inbound.host || '',
        path: net === 'grpc' ? (inbound.service_name || '') : (inbound.path || '/'),
        tls: inbound.security === 'tls' ? 'tls' : '',
        sni: inbound.sni || '', alpn: inbound.alpn || '', fp: inbound.fingerprint || '',
      };
      return 'vmess://' + b64(JSON.stringify(obj));
    }
    case 'trojan': {
      const q = streamParams(inbound, client);
      if (!q.get('security') || q.get('security') === 'none') q.set('security', 'tls');
      if (!q.get('sni') && inbound.sni) q.set('sni', inbound.sni);
      return `trojan://${encodeURIComponent(client.password)}@${hp}?${q.toString()}#${remark}`;
    }
    case 'shadowsocks': {
      const userinfo = Buffer.from(`${inbound.ss_method}:${client.password}`, 'utf8').toString('base64url');
      return `ss://${userinfo}@${hp}#${remark}`;
    }
    case 'wireguard': {
      const q = new URLSearchParams();
      if (inbound.wg_public_key) q.set('publickey', inbound.wg_public_key);
      q.set('address', (client.wg_allowed_ips || '10.0.0.2/32').split(',')[0].trim());
      q.set('mtu', String(inbound.wg_mtu || 1420));
      q.set('reserved', '0,0,0');
      return `wireguard://${encodeURIComponent(client.wg_private_key || '')}@${hp}?${q.toString()}#${remark}`;
    }
    case 'socks': {
      const userinfo = Buffer.from(`${client.email}:${client.password}`, 'utf8').toString('base64url');
      return `socks://${userinfo}@${hp}#${remark}`;
    }
    case 'http':
      return `http://${encodeURIComponent(client.email)}:${encodeURIComponent(client.password)}@${hp}#${remark}`;
    default:
      return '';
  }
}

function subscriptionUrl(subId, settings, req) {
  const proto = settings.sub_domain ? 'https' : (req && req.socket && req.socket.encrypted ? 'https' : 'http');
  let host = settings.sub_domain || (req && req.headers && req.headers.host) || '127.0.0.1';
  if (!settings.sub_domain && settings.sub_port && +settings.sub_port > 0 && req && req.headers.host) {
    host = req.headers.host.split(':')[0] + ':' + settings.sub_port;
  }
  const subPath = (settings.sub_path || 'sub').replace(/^\/+|\/+$/g, '');
  return `${proto}://${host}/${subPath}/${encodeURIComponent(subId)}`;
}

// Client-side Xray outbound JSON (for JSON subscription format)
function clientOutbound(inbound, client, settings, reqHost) {
  const addr = addressFor(inbound, settings, reqHost);
  const port = portFor(inbound);
  const tag = remarkFor(inbound, client, settings);
  const stream = streamSettingsClient(inbound);
  switch (inbound.protocol) {
    case 'vless':
      return { tag, protocol: 'vless', settings: { vnext: [{ address: addr, port, users: [{ id: client.uuid, encryption: 'none', flow: client.flow || '' }] }] }, streamSettings: stream };
    case 'vmess':
      return { tag, protocol: 'vmess', settings: { vnext: [{ address: addr, port, users: [{ id: client.uuid, alterId: 0, security: 'auto' }] }] }, streamSettings: stream };
    case 'trojan':
      return { tag, protocol: 'trojan', settings: { servers: [{ address: addr, port, password: client.password, flow: client.flow || '' }] }, streamSettings: stream };
    case 'shadowsocks':
      return { tag, protocol: 'shadowsocks', settings: { servers: [{ address: addr, port, method: inbound.ss_method, password: client.password }] } };
    case 'wireguard':
      return { tag, protocol: 'wireguard', settings: { secretKey: client.wg_private_key, address: [(client.wg_allowed_ips || '10.0.0.2/32').split(',')[0].trim()], peers: [{ publicKey: inbound.wg_public_key, endpoint: hostPort(addr, port), allowedIPs: ['0.0.0.0/0', '::/0'] }], mtu: inbound.wg_mtu || 1420 } };
    case 'socks':
      return { tag, protocol: 'socks', settings: { servers: [{ address: addr, port, users: [{ user: client.email, pass: client.password }] }] } };
    case 'http':
      return { tag, protocol: 'http', settings: { servers: [{ address: addr, port, users: [{ user: client.email, pass: client.password }] }] } };
    default:
      return null;
  }
}
function streamSettingsClient(inbound) {
  const net = inbound.transport || 'tcp';
  const s = { network: net, security: inbound.security || 'none' };
  if (net === 'ws') s.wsSettings = { path: inbound.path || '/', headers: inbound.host ? { Host: inbound.host } : {} };
  if (net === 'httpupgrade') s.httpupgradeSettings = { path: inbound.path || '/', host: inbound.host || '' };
  if (net === 'xhttp') s.xhttpSettings = { path: inbound.path || '/', host: inbound.host || '', mode: inbound.xhttp_mode || 'auto' };
  if (net === 'grpc') s.grpcSettings = { serviceName: inbound.service_name || '' };
  if (s.security === 'tls') s.tlsSettings = { serverName: inbound.sni || '', alpn: inbound.alpn ? inbound.alpn.split(',').map((x) => x.trim()) : undefined, fingerprint: inbound.fingerprint || 'chrome', allowInsecure: !!inbound.allow_insecure };
  if (s.security === 'reality') {
    s.realitySettings = {
      serverName: inbound.sni || (inbound.reality_server_names || '').split(',')[0].trim(),
      publicKey: inbound.reality_public_key,
      shortId: (inbound.reality_short_ids || '').split(',').map((x) => x.trim()).filter(Boolean)[0] || '',
      fingerprint: inbound.fingerprint || 'chrome', spiderX: '/',
    };
  }
  return s;
}

// Clash / Mihomo YAML subscription (proxies section)
function clashYaml(pairs, settings, reqHost) {
  const lines = ['proxies:'];
  const names = [];
  for (const { inbound, client } of pairs) {
    const addr = addressFor(inbound, settings, reqHost);
    const port = portFor(inbound);
    const name = remarkFor(inbound, client, settings).replace(/"/g, '');
    names.push(name);
    const net = inbound.transport || 'tcp';
    const wsOpts = (net === 'ws') ? `, ws-opts: {path: "${inbound.path || '/'}", headers: {Host: "${inbound.host || inbound.sni || addr}"}}` : '';
    const grpcOpts = (net === 'grpc') ? `, grpc-opts: {grpc-service-name: "${inbound.service_name || ''}"}` : '';
    const netPart = net === 'tcp' ? '' : `, network: ${net === 'httpupgrade' || net === 'xhttp' ? 'ws' : net}`;
    if (inbound.protocol === 'vless') {
      let extra = '';
      if (inbound.security === 'tls') extra = `, tls: true, servername: "${inbound.sni || addr}", client-fingerprint: ${inbound.fingerprint || 'chrome'}`;
      if (inbound.security === 'reality') extra = `, tls: true, servername: "${inbound.sni || (inbound.reality_server_names || '').split(',')[0].trim()}", client-fingerprint: ${inbound.fingerprint || 'chrome'}, reality-opts: {public-key: "${inbound.reality_public_key}", short-id: "${(inbound.reality_short_ids || '').split(',')[0].trim()}"}`;
      if (client.flow) extra += `, flow: ${client.flow}`;
      lines.push(`  - {name: "${name}", type: vless, server: ${addr}, port: ${port}, uuid: ${client.uuid}, udp: true${netPart}${extra}${wsOpts}${grpcOpts}}`);
    } else if (inbound.protocol === 'vmess') {
      const tls = inbound.security === 'tls' ? `, tls: true, servername: "${inbound.sni || addr}"` : '';
      lines.push(`  - {name: "${name}", type: vmess, server: ${addr}, port: ${port}, uuid: ${client.uuid}, alterId: 0, cipher: auto, udp: true${netPart}${tls}${wsOpts}${grpcOpts}}`);
    } else if (inbound.protocol === 'trojan') {
      lines.push(`  - {name: "${name}", type: trojan, server: ${addr}, port: ${port}, password: "${client.password}", udp: true, sni: "${inbound.sni || addr}"${netPart}${wsOpts}${grpcOpts}}`);
    } else if (inbound.protocol === 'shadowsocks') {
      lines.push(`  - {name: "${name}", type: ss, server: ${addr}, port: ${port}, cipher: ${inbound.ss_method}, password: "${client.password}", udp: true}`);
    } else if (inbound.protocol === 'wireguard') {
      lines.push(`  - {name: "${name}", type: wireguard, server: ${addr}, port: ${port}, ip: "${(client.wg_allowed_ips || '10.0.0.2/32').split('/')[0]}", private-key: "${client.wg_private_key}", public-key: "${inbound.wg_public_key}", udp: true, mtu: ${inbound.wg_mtu || 1420}}`);
    } else if (inbound.protocol === 'socks') {
      lines.push(`  - {name: "${name}", type: socks5, server: ${addr}, port: ${port}, username: "${client.email}", password: "${client.password}", udp: true}`);
    }
  }
  lines.push('proxy-groups:', '  - {name: "Today Sign", type: select, proxies: [' + names.map((n) => `"${n}"`).join(', ') + ']}');
  lines.push('rules:', '  - MATCH,Today Sign');
  return lines.join('\n') + '\n';
}

function clientState(client, inbound) {
  const t = Date.now();
  if (!client.enabled) return 'disabled';
  if (client.auto_disabled) return client.disabled_reason || 'auto-disabled';
  if (inbound && !inbound.enabled) return 'inbound-disabled';
  if (client.expiry_ms > 0 && client.expiry_ms <= t) return 'expired';
  if (client.traffic_limit_gb > 0 && (client.up + client.down) >= client.traffic_limit_gb * GB) return 'traffic-exhausted';
  return 'active';
}
function isUsable(client, inbound) { return clientState(client, inbound) === 'active'; }

module.exports = { PROTOCOLS, TRANSPORTS, remarkFor, addressFor, portFor, shareLink, subscriptionUrl, clientOutbound, clashYaml, clientState, isUsable };
