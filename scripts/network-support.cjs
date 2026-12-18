function createNetworkSupport({ axios, Logger }) {
  const net = require('net'), http = require('http'), https = require('https');
  const dns = require('dns').promises, crypto = require('crypto');
  const botDomain = value => /(^|\.)apps\.bot-hosting\.cloud$/i.test(host(value));
  const edgeDomain = host => botDomain(host) || /(^|\.)(up\.railway\.app|replit\.app)$/i.test(host || '');
  function host(value) {
    let input = String(value || '').trim();
    if (!input || /[\s\\@]/.test(input)) return '';
    if (net.isIP(input)) return input.toLowerCase();
    try {
      const parsed = new URL(input.includes('://') ? input : 'http://' + input);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return '';
      return parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
    } catch { return ''; }
  }
  function publicIp(value) {
    let ip = host(value);
    const family = net.isIP(ip);
    if (family === 4) {
      const [a,b,c] = ip.split('.').map(Number);
      return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254)
        || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
        || (a === 100 && b >= 64 && b <= 127) || (a === 198 && [18,19].includes(b))
        || (a === 192 && b === 0 && [0,2].includes(c)) || (a === 198 && b === 51 && c === 100)
        || (a === 203 && b === 0 && c === 113));
    }
    if (family === 6) {
      ip = new URL('http://[' + ip + ']').hostname.slice(1, -1);
      if (/^::ffff:/i.test(ip)) {
        const tail = ip.slice(7), parts = tail.split(':');
        if (net.isIP(tail) === 4) return publicIp(tail);
        if (parts.length === 2) {
          const packed = (parseInt(parts[0],16) * 65536 + parseInt(parts[1],16)) >>> 0;
          return publicIp([packed >>> 24,(packed >>> 16) & 255,(packed >>> 8) & 255,packed & 255].join('.'));
        }
        return false;
      }
      return /^[23][0-9a-f]{3}:/.test(ip) && !/^2001:db8:/.test(ip);
    }
    return false;
  }
  const publicHost = value => {
    const name = host(value);
    if (!name) return false;
    if (net.isIP(name)) return publicIp(name);
    return name.length <= 253 && name.includes('.') && !/(^|\.)(localhost|local|internal|test|invalid|example|replit\.dev)$/.test(name)
      && name.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part));
  };

  // ---- Public address / TLS detection (v2.4.0) ----
  // Many one-port hosts terminate TLS at their edge and forward plain HTTP
  // to the panel on an assigned internal PORT, e.g. the public address is
  // https://todaysign.go.altare.global while the panel listens on :8080.
  // Generated configs must then use port 443 + security=tls + sni/host =
  // public host, not the internal port with plain transport. Detection
  // precedence (highest first): env (PUBLIC_URL / PUBLIC_HOST+PUBLIC_PORT+
  // PUBLIC_SCHEME / SUB_BASE / PUBLIC_BASE_URL / DOMAIN with scheme or
  // port), panel Settings override, current request proxy headers,
  // learned+persisted public origin, edge-domain/FORCE_HTTPS default,
  // plain http://host:PORT default (direct VPS/Docker).
  const validPort = value => {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : 0;
  };
  const defaultPortFor = scheme => scheme === 'https' ? 443 : 80;
  function authorityParts(value) {
    let input = String(value || '').trim();
    if (!input || /[\s\\@]/.test(input)) return { host: '', port: 0 };
    if (input.includes('://')) { try { input = new URL(input).host; } catch { return { host: '', port: 0 }; } }
    input = input.split('/')[0];
    const bracket = /^\[([^\]]+)\](?::(\d+))?$/.exec(input);
    if (bracket) return { host: host(bracket[1]), port: validPort(bracket[2]) };
    const match = /^(.+?):(\d+)$/.exec(input);
    if (match && !net.isIP(input)) return { host: host(match[1]), port: validPort(match[2]) };
    return { host: host(input), port: 0 };
  }
  function originString(scheme, name, port, pathname = '') {
    const address = host(name);
    if (!address || !['http', 'https'].includes(scheme)) return '';
    const shown = net.isIP(address) === 6 ? '[' + address + ']' : address;
    const suffix = port && port !== defaultPortFor(scheme) ? ':' + port : '';
    const cleanPath = pathname && pathname !== '/' ? '/' + String(pathname).replace(/^\/+|\/+$/g, '') : '';
    return scheme + '://' + shown + suffix + cleanPath;
  }
  // Normalize a user/env supplied public address to an origin string.
  // Accepts https://host[:port][/path], host, host:port, IP[:port].
  // Bare hostname => https (provider edge); bare IP => http on the panel
  // port; host:port => https only for well-known TLS ports, else http.
  // Include the scheme to remove any ambiguity. Throws on invalid input.
  function parsePublicAddress(value, config = {}) {
    const input = String(value || '').trim();
    if (!input) return '';
    if (/[\s\\]/.test(input)) throw Error('Public address must be a hostname, IP or HTTP(S) address without spaces.');
    if (input.includes('://')) {
      let parsed;
      try { parsed = new URL(input); } catch { throw Error('Public address is not a valid URL.'); }
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.port === '0' || !host(parsed.hostname))
        throw Error('Public address must be an HTTP(S) address with a valid host/port and no credentials, query or fragment.');
      return originString(parsed.protocol.slice(0, -1), parsed.hostname, validPort(parsed.port) || defaultPortFor(parsed.protocol.slice(0, -1)), parsed.pathname);
    }
    const slash = input.indexOf('/');
    const authority = slash >= 0 ? input.slice(0, slash) : input;
    const pathname = slash >= 0 ? input.slice(slash) : '';
    if (pathname && !/^\/[A-Za-z0-9/_.=@-]*$/.test(pathname)) throw Error('Public address path contains unsupported characters.');
    const parts = authorityParts(authority);
    if (!parts.host) throw Error('Public address must contain a valid hostname or IP address.');
    const tlsPorts = [443, 8443, 2053, 2083, 2087, 2096];
    let scheme, port = parts.port;
    if (config.forceHttps || edgeDomain(parts.host)) scheme = 'https';
    else if (!port) scheme = net.isIP(parts.host) ? 'http' : 'https';
    else scheme = tlsPorts.includes(port) ? 'https' : 'http';
    if (!port) port = scheme === 'https' ? 443 : (validPort(config.publicPort) || 80);
    return originString(scheme, parts.host, port, pathname);
  }
  // Env overrides: PUBLIC_URL (full address) wins, then PUBLIC_HOST with
  // PUBLIC_SCHEME / PUBLIC_PORT. PUBLIC_SCHEME/PUBLIC_PORT alone are kept
  // as modifiers (config.publicSchemeEnv/publicPortEnv) applied by
  // resolvePublic to whatever address is detected. Throws on bad values
  // so a typo is loud at startup instead of silently generating bad links.
  function envPublicOrigin(env = {}, config = {}) {
    const scheme = String(env.PUBLIC_SCHEME || '').trim().toLowerCase();
    if (scheme && !['http', 'https'].includes(scheme)) throw Error('PUBLIC_SCHEME must be http or https.');
    const port = env.PUBLIC_PORT === undefined || env.PUBLIC_PORT === '' ? 0 : validPort(env.PUBLIC_PORT);
    if (env.PUBLIC_PORT && !port) throw Error('PUBLIC_PORT must be between 1 and 65535.');
    if (env.PUBLIC_URL) {
      const parsed = new URL(parsePublicAddress(env.PUBLIC_URL, config));
      if (scheme) parsed.protocol = scheme + ':';
      if (port) parsed.port = String(port);
      return { origin: originString(parsed.protocol.slice(0, -1), parsed.hostname, validPort(parsed.port) || defaultPortFor(parsed.protocol.slice(0, -1)), parsed.pathname), via: 'PUBLIC_URL' };
    }
    if (env.PUBLIC_HOST) {
      const parsed = new URL(parsePublicAddress(env.PUBLIC_HOST, config));
      const finalScheme = scheme || parsed.protocol.slice(0, -1);
      const finalPort = port || validPort(parsed.port) || defaultPortFor(finalScheme);
      return { origin: originString(finalScheme, parsed.hostname, finalPort, parsed.pathname), via: 'PUBLIC_HOST' };
    }
    return null;
  }
  // Parse reverse-proxy headers of one request. Handles X-Forwarded-Proto/
  // Host/Port, RFC 7239 Forwarded (proto=/host=), X-Forwarded-Ssl and
  // Cloudflare cf-visitor. When proto=https and no forwarded port is given,
  // an authority port equal to the internal panel PORT is stripped (443);
  // a different authority port is kept as the public TLS port.
  function forwardedInfo(headers = {}, config = {}) {
    const first = value => String(Array.isArray(value) ? value[0] : value || '').split(',')[0].trim();
    const forwarded = {};
    for (const pair of first(headers.forwarded).split(';')) {
      const eq = pair.indexOf('=');
      if (eq > 0) forwarded[pair.slice(0, eq).trim().toLowerCase()] = pair.slice(eq + 1).trim().replace(/^"|"$/g, '');
    }
    let proto = (first(headers['x-forwarded-proto']) || forwarded.proto || first(headers['x-forwarded-scheme'])).toLowerCase();
    if (!proto && /^(on|1|true|https)$/i.test(first(headers['x-forwarded-ssl']))) proto = 'https';
    if (!proto && headers['cf-visitor']) {
      try { proto = String(JSON.parse(first(headers['cf-visitor'])).scheme || '').toLowerCase(); } catch {}
    }
    if (!['http', 'https'].includes(proto)) proto = '';
    const authority = first(headers['x-forwarded-host']) || forwarded.host || first(headers.host);
    const parts = authorityParts(authority);
    const forwardedPort = validPort(first(headers['x-forwarded-port']));
    let port = 0;
    if (proto === 'https') port = forwardedPort || (parts.port && parts.port !== validPort(config.publicPort) ? parts.port : 443);
    else if (proto === 'http') port = forwardedPort || parts.port || 80;
    const viaProxy = !!(headers['x-forwarded-proto'] || headers['x-forwarded-host'] || headers['x-forwarded-port'] || headers.forwarded || headers['x-forwarded-ssl'] || headers['cf-visitor']);
    return {
      proto, host: parts.host, port, https: proto === 'https', viaProxy,
      origin: proto && parts.host ? originString(proto, parts.host, port) : ''
    };
  }
  function resolvePublic(config = {}, name = '') {
    const candidates = [
      ['env', config.envPublicOrigin],
      ['env', config.subBase],
      ['env', config.publicBaseUrl],
      ['settings', config.settingsPublicOrigin],
      ['header', config.headerPublicOrigin],
      ['learned', config.learnedPublicOrigin]
    ];
    let chosen = null;
    for (const [source, value] of candidates) {
      if (!value) continue;
      let parsed;
      try { parsed = new URL(parsePublicAddress(value, config)); }
      catch (error) { if (source === 'env') throw error; continue; }
      chosen = { source, url: parsed };
      break;
    }
    if (!chosen) {
      const fallback = host(config.forceHost && config.domain ? config.domain : name) || host(config.domain);
      if (!fallback) return null;
      const secure = config.forceHttps || edgeDomain(fallback);
      const scheme = secure ? 'https' : 'http';
      const port = secure ? 443 : (validPort(config.publicPort) || 8080);
      chosen = { source: 'default', url: new URL(originString(scheme, fallback, port)) };
    }
    const url = chosen.url;
    let source = chosen.source;
    // FORCE_HTTPS upgrades detected (not explicitly configured) addresses;
    // an internal/80 port is dropped in favour of 443, custom ports kept.
    if (config.forceHttps && !['env', 'settings'].includes(source) && url.protocol === 'http:') {
      const oldPort = validPort(url.port) || 80;
      url.protocol = 'https:';
      url.port = oldPort === 80 || oldPort === validPort(config.publicPort) ? '' : String(oldPort);
    }
    if (config.publicSchemeEnv && ['http', 'https'].includes(config.publicSchemeEnv)) {
      url.protocol = config.publicSchemeEnv + ':';
      source = 'env';
    }
    if (validPort(config.publicPortEnv)) { url.port = String(config.publicPortEnv); source = 'env'; }
    const scheme = url.protocol.slice(0, -1);
    const port = validPort(url.port) || defaultPortFor(scheme);
    return {
      url, origin: originString(scheme, url.hostname, port, url.pathname),
      scheme, host: host(url.hostname), port, tls: scheme === 'https', source
    };
  }
  function configuredOrigin(value, config = {}) {
    const input = String(value || '').trim(), address = host(input);
    if (!address || net.isIP(input)) return '';
    const secure = config.forceHttps || edgeDomain(address);
    const parsed = new URL(input.includes('://') ? input : (secure ? 'https://' : 'http://') + input);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.port === '0') throw Error('DOMAIN must be a hostname, IP or HTTP(S) address with a valid port and no credentials, query or fragment.');
    return input.includes('://') || parsed.port || /:\d+(?:\/|$)/.test(input) ? parsed.origin : '';
  }
  function origin(config, name) {
    const resolved = resolvePublic(config, name);
    if (resolved) return resolved.url;
    const address = host(name) || '127.0.0.1';
    const ipv6 = net.isIP(address) === 6 ? '[' + address + ']' : address;
    return new URL('http://' + ipv6 + ':' + (validPort(config.publicPort) || 8080));
  }
  function linkEndpoint(config, name) {
    let resolved = null;
    try { resolved = resolvePublic(config, name); } catch {}
    const address = host(name);
    if (!resolved) {
      const edge = edgeDomain(address);
      const port = process.env.LINK_PORT ? Number(process.env.LINK_PORT) : edge ? 443 : config.publicPort;
      const tls = process.env.LINK_TLS !== undefined ? ['true','1'].includes(process.env.LINK_TLS) : edge;
      return { host: address, port, tls, sni: address, scheme: tls ? 'https' : 'http', source: 'default', origin: '' };
    }
    // LINK_PORT / LINK_TLS remain explicit last-resort overrides for the
    // config endpoint only; the subscription URL keeps the public scheme.
    const port = process.env.LINK_PORT ? Number(process.env.LINK_PORT) : resolved.port;
    const tls = process.env.LINK_TLS !== undefined ? ['true','1'].includes(process.env.LINK_TLS) : resolved.tls;
    return {
      host: config.forceHost ? host(config.forceHost) : resolved.host,
      port, tls,
      sni: config.forceHost && config.domain ? config.domain : resolved.host,
      scheme: resolved.scheme, source: resolved.source, origin: resolved.origin
    };
  }
  async function discoverIp(options = {}) {
    const request = options.request || axios.get.bind(axios);
    const controller = new AbortController();
    try {
      return await Promise.any([
        ['https://api.ipify.org?format=text', value => value],
        ['https://ifconfig.me/ip', value => value],
        ['https://1.1.1.1/cdn-cgi/trace', value => String(value).match(/^ip=([^\r\n]+)$/m)?.[1]],
      ].map(async ([url, extract]) => {
        const response = await request(url, {timeout:3500, maxContentLength:4096, signal:controller.signal, responseType:'text'});
        const ip = String(extract(response.data) || '').trim();
        if (!net.isIP(ip) || !publicIp(ip)) throw Error('No valid public IP');
        return ip;
      }));
    } catch { return ''; } finally { controller.abort(); }
  }
  const failure = (code, message) => Object.assign(new Error(message), {code});
  async function addresses(name, lookup = dns.lookup.bind(dns), allowLocal = false) {
    let timer;
    try {
      const result = net.isIP(name) ? [{address:name, family:net.isIP(name)}] : await Promise.race([
        lookup(name, {all:true}),
        new Promise((_, reject) => { timer = setTimeout(() => reject(failure('DNS_TIMEOUT','Response DNS was not received in time.')), 4000); }),
      ]);
      if (!result.length) throw failure('DNS_EMPTY','For this domain no IP was not found.');
      if (!allowLocal && result.some(item => !publicIp(item.address))) throw failure('PRIVATE_ADDRESS','The public address to IP points to a private or unroutable address.');
      return result.sort((a,b) => a.family - b.family);
    } finally { clearTimeout(timer); }
  }
  function probe(url, ip, challenge, proof, websocket = false, options = {}) {
    return new Promise((resolve, reject) => {
      const started = Date.now(), secure = url.protocol === 'https:', key = crypto.randomBytes(16).toString('base64');
      const target = new URL(url);
      target.pathname = websocket ? '/Telegram=@TodaysignVPN' : target.pathname.replace(/\/$/, '') + '/.well-known/todaysign-connectivity';
      target.search = websocket ? '' : '?challenge=' + challenge;
      const transport = secure ? https : http;
      const request = transport.request(target, {
        agent:false, family:ip.family, rejectUnauthorized:true,
        lookup:(_, options, callback) => callback(null, options.all ? [ip] : ip.address, ip.family),
        headers:websocket ? {Connection:'Upgrade',Upgrade:'websocket','Sec-WebSocket-Version':'13','Sec-WebSocket-Key':key} : {Accept:'application/json','Cache-Control':'no-store'},
      });
      const timer = setTimeout(() => request.destroy(failure('CONNECT_TIMEOUT','Connection to the public address was not established in time.')), options.timeoutMs || 6000);
      let settled = false;
      const done = (error, value) => { if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : resolve(value); };
      request.once('upgrade', (response, socket) => {
        const expected = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
        socket.destroy();
        if (!websocket) return done(failure('WRONG_ENDPOINT','The panel entry did not give a valid response to the connection check.'));
        if (response.statusCode !== 101 || response.headers['sec-websocket-accept'] !== expected) return done(failure('WS_INVALID','Response WebSocket is not valid.'));
        done(null, {latencyMs:Date.now()-started});
      });
      request.once('response', response => {
        if (websocket) { response.destroy(); return done(failure('WS_UNAVAILABLE','The public entry does not allow connection WebSocket does not allow (HTTP '+response.statusCode+').')); }
        const chunks = []; let size = 0;
        response.on('data', chunk => {
          size += chunk.length;
          if (size > 4096) response.destroy(failure('PROBE_RESPONSE','The check response is too large.'));
          else chunks.push(chunk);
        });
        response.once('error', error => done(error));
        response.once('aborted', () => done(failure('PROBE_ABORTED','The connection check response was incomplete.')));
        response.once('end', () => {
          let body; try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch {}
          if (response.statusCode !== 200 || body?.proof !== proof) return done(failure('WRONG_ENDPOINT','This address did not reach this panel; check the domain, port and host settings.'));
          done(null, {latencyMs:Date.now()-started});
        });
      });
      request.once('error', error => done(error)); request.end();
    });
  }
  class Diagnostics {
    constructor(config, options = {}) {
      this.config = config; this.options = options; this.secret = crypto.randomBytes(32);
      this.result = {state:'pending',checkedAt:null,checks:[],message:'The public address check runs after startup.',iranReachability:'unverified'};
    }
    proof(challenge) { return crypto.createHmac('sha256', this.secret).update(challenge).digest('hex'); }
    snapshot() { return this.result; }
    async check(name, engines = {}, force = false) {
      const config = this.config;
      let url, detected = null;
      try { detected = resolvePublic(config, name); url = detected ? detected.url : origin(config, name); } catch {}
      const key = url?.origin || String(name);
      if (this.pending?.key === key) return this.pending.promise;
      if (!force && this.result.endpoint === key && Date.now() - Date.parse(this.result.checkedAt) < 60000) return this.result;
      const run = async () => {
        const checks = [];
        const add = (id, state, message, extra = {}) => checks.push({id,state,message,...extra});
        if (!url || !publicHost(url.hostname)) add('endpoint','error','No valid public address is set; set PUBLIC_URL (or PUBLIC_BASE_URL), enter the public address in the panel Settings, or open the panel through its public HTTPS address once so it is learned.');
        else {
          add('endpoint','ok','The public address structure is valid.');
          try {
            const ips = await addresses(host(url.hostname), this.options.lookup);
            add('dns','ok','The public address in DNS was found.',{addresses:ips.map(item=>item.address)});
            const challenge = crypto.randomBytes(16).toString('hex');
            let response, used, lastError;
            for (const ip of ips.slice(0,2)) {
              try { response = await (this.options.probe || probe)(url,ip,challenge,this.proof(challenge)); used = ip; break; }
              catch (error) { lastError = error; }
            }
            if (!response) throw lastError;
            add('panel','ok','The public address reached this panel.',response);
            add('tls',url.protocol === 'https:' ? 'ok' : 'warning',url.protocol === 'https:' ? 'Certificate HTTPS and domain name are valid.' : 'Subscription with HTTP is served; for easy adding in v2rayNG domain HTTPS enable it.');
            try {
              await (this.options.probe || probe)(url,used,challenge,this.proof(challenge),true);
              add('websocket','ok','Entry WebSocket For configs WS is available.');
            } catch (error) { add('websocket','warning',error.message + ' For configs WS, the host must pass the connection path with WebSocket pass it through; the panel opening alone is not enough.'); }
          } catch (error) {
            const tlsError = /CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/.test(error.code || '');
            add(tlsError ? 'tls' : 'panel','error',tlsError ? 'Certificate HTTPS is not valid or does not match the domain; check the host certificate and domain.' : error.message,{code:error.code || 'NETWORK_ERROR'});
          }
        }
        add('engines',engines.singbox || engines.xray ? 'ok' : 'warning',engines.singbox || engines.xray ? 'At least one connection engine is active.' : 'The connection engine is not ready yet; check the engine install log.');
        if (url) {
          const endpoint = linkEndpoint(config,config.forceHost || name);
          const publicPort = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
          const sameHost = endpoint.host === host(url.hostname);
          if (!sameHost) add('link','warning','The connection address differs from the panel address; access via IP or alternate host must be tested separately.');
          else if (endpoint.port !== publicPort || endpoint.tls !== (url.protocol === 'https:')) add('link','warning','Port or TLS config differs from the panel entry; LINK_PORT and LINK_TLS check it.');
          else add('link','ok','Address, port and TLS config matches the entry settings.');
        }
        add('iran','unverified','Access from Iran internet must be tested from the user own network; the server check does not confirm operator filtering status.');
        const state = checks.some(check=>check.state === 'error') ? 'error' : checks.some(check=>check.state === 'warning') ? 'warning' : 'ok';
        this.result = {state,endpoint:key,publicEndpoint:detected ? {url:detected.origin,scheme:detected.scheme,host:detected.host,port:detected.port,tls:detected.tls,source:detected.source} : null,checkedAt:new Date().toISOString(),checks,iranReachability:'unverified',message:state === 'ok' ? 'The public address and connection entry were checked from the server side.' : 'Review the reported items before delivering the subscription.'};
        return this.result;
      };
      const promise = run(); this.pending = {key,promise};
      try { return await promise; } finally { if (this.pending?.promise === promise) this.pending = null; }
    }
  }
  const DEFAULT_CLEAN_CANDIDATES = [
    '104.18.7.231', '104.18.6.231', '104.18.2.161', '104.18.3.161',
    '104.18.26.120', '104.18.27.120', '104.18.32.7', '104.18.33.7',
    '104.19.192.10', '104.19.193.10', '104.19.240.25', '104.19.241.25',
    '104.21.10.15', '104.21.32.39', '104.21.48.84', '104.21.64.12',
    '104.22.10.50', '104.22.11.50', '104.24.10.10', '104.24.11.10',
    '104.25.10.10', '104.26.10.228', '104.26.11.228', '104.27.130.10',
    '172.64.32.10', '172.64.144.10', '172.64.155.10', '172.64.200.15',
    '172.67.70.1', '172.67.130.15', '172.67.160.20', '172.67.190.25', '172.67.210.30',
    '188.114.96.3', '188.114.97.3', '188.114.98.3', '188.114.99.3',
    '188.114.96.7', '188.114.97.7', '162.159.135.42', '162.159.136.42',
    '162.159.137.42', '162.159.138.42', '108.162.198.10', '141.101.90.10'
  ];
  function probeEdgeOnce(ip, targetHost, portNumber = 443, timeoutMs = 2800) {
    return new Promise(resolve => {
      const started = Date.now();
      const req = https.request({
        host: ip,
        port: portNumber,
        path: '/healthz',
        method: 'GET',
        servername: targetHost,
        rejectUnauthorized: true,
        agent: false,
        headers: { Host: targetHost, Accept: 'application/json', 'Cache-Control': 'no-store' },
        timeout: timeoutMs
      }, res => {
        let body = '';
        res.on('data', chunk => { if (body.length < 512) body += chunk; });
        res.on('end', () => {
          const rtt = Date.now() - started;
          const ok = res.statusCode === 200 && body.includes('"ok":true');
          resolve(ok ? rtt : null);
        });
      });
      req.on('timeout', () => { req.destroy(); resolve(null); });
      req.on('error', () => resolve(null));
      req.end();
    });
  }
  async function scanCleanEdges(targetHost, options = {}) {
    const cleanHost = host(targetHost);
    if (!cleanHost || net.isIP(cleanHost)) {
      return { ok: false, targetHost: cleanHost, items: [], scanned: 0, note: 'Scan IP Edge CDN requires a domain HTTPS valid on the panel is.' };
    }
    const extra = Array.isArray(options.candidates) ? options.candidates : [];
    const pool = [];
    const seen = new Set();
    for (const raw of [...extra, ...DEFAULT_CLEAN_CANDIDATES]) {
      const candidate = host(raw);
      if (candidate && net.isIP(candidate) && publicIp(candidate) && !seen.has(candidate)) {
        seen.add(candidate);
        pool.push(candidate);
        if (pool.length >= 64) break;
      }
    }
    const portNumber = Number.isInteger(options.port) && options.port > 0 && options.port <= 65535 ? options.port : 443;
    const samplesCount = options.samples === 1 ? 1 : 2;
    const concurrency = 12;
    const items = [];
    let cursor = 0;
    const worker = async () => {
      while (cursor < pool.length) {
        const ip = pool[cursor++];
        const r1 = await probeEdgeOnce(ip, cleanHost, portNumber, 2800);
        if (r1 === null) continue;
        const samples = [r1];
        for (let s = 1; s < samplesCount; s++) {
          const rs = await probeEdgeOnce(ip, cleanHost, portNumber, 2500);
          if (rs !== null) samples.push(rs);
        }
        const minMs = Math.min(...samples);
        const avgMs = Math.round(samples.reduce((a, b) => a + b, 0) / samples.length);
        let jitterMs = 0;
        if (samples.length > 1) {
          let diffs = 0;
          for (let i = 1; i < samples.length; i++) diffs += Math.abs(samples[i] - samples[i - 1]);
          jitterMs = Math.round(diffs / (samples.length - 1));
        }
        const score = Math.round(avgMs + jitterMs * 2.5);
        const subnet = ip.split('.').slice(0, 2).join('.') + '.x.x';
        items.push({ ip, port: portNumber, minMs, avgMs, jitterMs, score, subnet });
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, pool.length) }, () => worker()));
    items.sort((a, b) => a.score - b.score || a.minMs - b.minMs);
    return {
      ok: true,
      targetHost: cleanHost,
      scanned: pool.length,
      working: items.length,
      checkedAt: new Date().toISOString(),
      items,
      note: 'Recorded ping and jitter are between the server and Cloudflare edges; in clients Clash and sing-box lowest-ping IP is automatically selected from the Iran internet side.'
    };
  }
  return {host,publicIp,publicHost,botDomain,edgeDomain,configuredOrigin,origin,linkEndpoint,discoverIp,Diagnostics,addresses,probe,scanCleanEdges,DEFAULT_CLEAN_CANDIDATES,parsePublicAddress,envPublicOrigin,forwardedInfo,resolvePublic,authorityParts};
}
module.exports = createNetworkSupport;
