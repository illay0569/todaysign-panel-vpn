function createConfigStudio({ LinkGenerator, TransportSupport, Logger }) {
  const fs = require('fs'), path = require('path'), crypto = require('crypto'), net = require('net');
  const { spawn, execFile } = require('child_process');
  const clone = value => JSON.parse(JSON.stringify(value));
  const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
  const fingerprints = ['', 'chrome', 'firefox', 'safari', 'edge', 'ios', 'android', 'random', 'randomized', '360', 'qq'];
  const defaultPath = '/Telegram=@TodaysignVPN';
  function host(value) {
    if (typeof value !== 'string') fail('The server address is not valid.');
    value = value.trim().replace(/^\[|\]$/g, '').toLowerCase();
    if (!value || value.length > 253 || (!net.isIP(value) && !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(value))) fail('Domain or IP without https and path.');
    return value;
  }
  function port(value) { if (!Number.isInteger(value) || value < 1 || value > 65535) fail('Port must be between 1 and 65535.'); return value; }
  function label(value) {
    if (typeof value !== 'string' || !value.trim() || value.length > 80 || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value)) fail('Config name is not valid (maximum 80 characters).');
    return value.trim();
  }
  function stream(protocol, transport, security, values) {
    if (!['tcp', 'ws', 'grpc', 'httpupgrade', 'xhttp'].includes(transport)) fail('This transport type is not supported.');
    if (!['none', 'tls', 'reality'].includes(security)) fail('This security type is not supported.');
    const s = { network: transport, security };
    if (security === 'tls') s.tlsSettings = { serverName: values.sni || values.host, allowInsecure: values.insecure === '1', ...(values.fp ? { fingerprint: values.fp } : {}), ...(values.alpn ? { alpn: values.alpn.split(',') } : {}) };
    if (security === 'reality') {
      if (!values.pbk || !values.sni) fail('For Reality public key and SNI is required.');
      s.realitySettings = { serverName: values.sni, fingerprint: values.fp || 'chrome', publicKey: values.pbk, shortId: values.sid || '', spiderX: values.spx || '/' };
    }
    if (transport === 'ws') s.wsSettings = { path: values.path || '/', headers: { Host: values.host || values.sni || '' } };
    if (transport === 'httpupgrade') s.httpupgradeSettings = { path: values.path || '/', host: values.host || values.sni || '' };
    if (transport === 'grpc') s.grpcSettings = { serviceName: values.serviceName || '', multiMode: values.mode === 'multi' };
    if (transport === 'xhttp') s.xhttpSettings = { path: values.path || '/', host: values.host || values.sni || '', mode: values.mode || 'auto' };
    return s;
  }
  function fromUri(input, tag = 'todaysign-upstream') {
    let ob;
    if (input.startsWith('vmess://')) {
      let v; try { v = JSON.parse(Buffer.from(input.slice(8), 'base64').toString('utf8')); } catch { fail('Link VMess is not valid.'); }
      ob = { protocol: 'vmess', settings: { vnext: [{ address: host(v.add), port: port(Number(v.port)), users: [{ id: v.id, alterId: Number(v.aid || 0), security: v.scy || 'auto' }] }] }, streamSettings: stream('vmess', v.net || 'tcp', v.tls === 'tls' ? 'tls' : 'none', { ...v, serviceName: v.path, insecure: String(v.insecure || '0') }) };
    } else {
      let u; try { u = new URL(input); } catch { fail('The connection link is not valid.'); }
      const protocol = u.protocol.slice(0, -1), address = host(u.hostname), endpointPort = port(Number(u.port));
      const values = Object.fromEntries(u.searchParams); values.host ||= address;
      const credential = decodeURIComponent(u.username);
      if (protocol === 'ss') {
        let credentials = credential.includes(':') ? credential : Buffer.from(credential, 'base64').toString('utf8');
        const split = credentials.indexOf(':'); if (split < 1) fail('Key Shadowsocks is not valid.');
        ob = { protocol: 'shadowsocks', settings: { servers: [{ address, port: endpointPort, method: credentials.slice(0, split), password: credentials.slice(split + 1) }] } };
        if (values.plugin) {
          if (!values.plugin.startsWith('v2ray-plugin;')) fail('This plugin Shadowsocks is not supported.');
          const opts = Object.fromEntries(values.plugin.split(';').slice(1).map(p => { const i = p.indexOf('='); return i < 0 ? [p, '1'] : [p.slice(0, i), p.slice(i + 1)]; }));
          ob.streamSettings = stream('shadowsocks', 'ws', opts.tls ? 'tls' : 'none', { host: opts.host || address, path: opts.path || '/', sni: opts.host || address });
        }
      } else if (['vless', 'trojan'].includes(protocol)) {
        ob = { protocol, settings: protocol === 'vless' ? { vnext: [{ address, port: endpointPort, users: [{ id: credential, encryption: values.encryption || 'none', ...(values.flow ? { flow: values.flow } : {}) }] }] } : { servers: [{ address, port: endpointPort, password: credential }] }, streamSettings: stream(protocol, values.type || 'tcp', values.security || (protocol === 'trojan' ? 'tls' : 'none'), { ...values, insecure: values.insecure || values.allowInsecure }) };
      } else fail('Link VLESS, VMess, Trojan or Shadowsocks is required.');
    }
    ob.tag = tag; return ob;
  }
  function fragmentProfile(input, tag = 'proxy', options = {}) {
    const main = fromUri(input, tag);
    const length = options.length || '100-200';
    const interval = options.interval || '10-20';
    const packets = options.packets || (main.streamSettings?.security === 'tls' ? 'tlshello' : '1-3');
    main.streamSettings = main.streamSettings || {};
    main.streamSettings.sockopt = {
      ...(main.streamSettings.sockopt || {}),
      dialerProxy: 'todaysign-fragment',
      tcpNoDelay: true,
      tcpKeepAliveIdle: 120
    };
    const fragmentOutbound = {
      tag: 'todaysign-fragment',
      protocol: 'freedom',
      settings: {
        domainStrategy: 'AsIs',
        fragment: { packets, length, interval }
      },
      streamSettings: {
        sockopt: { tcpNoDelay: true, tcpKeepAliveIdle: 120 }
      }
    };
    return {
      remarks: tag + ' · Fragment',
      log: { loglevel: 'warning' },
      dns: {
        servers: [
          'https://1.1.1.1/dns-query',
          'https://8.8.8.8/dns-query',
          { address: '1.1.1.1', domains: ['regexp:.*\\.ir$'] }
        ]
      },
      inbounds: [
        { tag: 'socks-in', port: 10808, listen: '127.0.0.1', protocol: 'socks', sniffing: { enabled: true, destOverride: ['http', 'tls'], routeOnly: true }, settings: { auth: 'noauth', udp: true } },
        { tag: 'http-in', port: 10809, listen: '127.0.0.1', protocol: 'http', sniffing: { enabled: true, destOverride: ['http', 'tls'], routeOnly: true } }
      ],
      outbounds: [
        main,
        fragmentOutbound,
        { tag: 'direct', protocol: 'freedom', settings: { domainStrategy: 'UseIP' } },
        { tag: 'block', protocol: 'blackhole' }
      ],
      routing: {
        domainStrategy: 'IPIfNonMatch',
        rules: [
          { type: 'field', ip: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8'], outboundTag: 'direct' },
          { type: 'field', domain: ['regexp:.*\\.ir$'], outboundTag: 'direct' }
        ]
      }
    };
  }
  function outbound(input) {
    if (typeof input !== 'string' || !input.trim() || input.length > 16000) fail('Link or Outbound JSON enter it.');
    input = input.trim();
    if (!input.startsWith('{')) return fromUri(input);
    let value; try { value = JSON.parse(input); } catch { fail('JSON is not valid.'); }
    if (value.outbounds) { if (!Array.isArray(value.outbounds) || value.outbounds.length !== 1) fail('Only one Outbound in JSON enter it.'); value = value.outbounds[0]; }
    if (!['vless', 'vmess', 'trojan', 'shadowsocks', 'socks', 'http'].includes(value.protocol) || !value.settings || Object.keys(value).some(k => !['protocol', 'tag', 'settings', 'streamSettings', 'mux'].includes(k))) fail('a Outbound Standard Xray is required; chained connections depending on detour is not accepted.');
    value = clone(value); value.tag = 'todaysign-upstream'; return value;
  }
  function singboxRoute(config) {
    const egress = config.configStudio?.egress;
    if (!egress?.enabled) return { outbounds: [{ type: 'direct', tag: 'direct' }], route: { final: 'direct' } };
    if (!config.configStudio.egressPort) return { outbounds: [{ type: 'block', tag: 'egress-unavailable' }], route: { final: 'egress-unavailable' } };
    return { outbounds: [{ type: 'socks', tag: 'todaysign-upstream', server: '127.0.0.1', server_port: config.configStudio.egressPort, version: '5' }], route: { final: 'todaysign-upstream' } };
  }
  class Studio {
    constructor(config, stateManager) {
      this.config = config; this.stateManager = stateManager; this.file = path.join(config.paths.dataDir, 'custom-configs.json');
      this.profiles = []; this.revision = 0; this.egress = { enabled: false }; this.pendingEgress = this.egress;
      try {
        if (fs.existsSync(this.file)) {
          const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
          if (saved.version !== 1 || !Array.isArray(saved.profiles) || !Number.isSafeInteger(saved.revision) || saved.revision < 0) throw new Error();
          const ids = new Set();
          for (const p of saved.profiles) {
            if (!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(p.id) || ids.has(p.id) || !Number.isSafeInteger(p.revision) || p.revision < 1) throw new Error();
            this.validate(p); ids.add(p.id);
          }
          if (typeof saved.egress?.enabled !== 'boolean') throw new Error();
          if (saved.egress.enabled) { label(saved.egress.name); outbound(saved.egress.input); }
          this.profiles = saved.profiles; this.revision = saved.revision; this.egress = saved.egress; this.pendingEgress = clone(saved.egress);
        }
      } catch { this.loadError = 'The custom configs file is not valid; custom-configs.json check it.'; this.egress = { enabled: true }; Logger.error(this.loadError); }
    }
    available() { if (this.loadError) fail(this.loadError, 503); }
    persist(profiles, egress = this.pendingEgress) {
      this.available();
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      const fd = fs.openSync(tmp, 'w', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify({ version: 1, revision: this.revision + 1, profiles, egress })); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, this.file); this.revision++; this.profiles = profiles; this.pendingEgress = egress;
    }
    generator(accountId, resolvedHost, active = true) {
      if (accountId === 'shared') return new LinkGenerator(this.config, this.stateManager.state, resolvedHost);
      const manager = this.config.userManager, u = manager?.find(accountId);
      if (!u || u.archivedAt) fail('The selected account does not exist.', 404);
      if (active && !manager.permitted(u)) fail('This account is not currently allowed to connect.', 403);
      return manager.generator(u, resolvedHost);
    }
    validate(p) {
      if (!p || typeof p !== 'object' || Array.isArray(p)) fail('Config data is not valid.');
      if (typeof p.accountId !== 'string' || (p.accountId !== 'shared' && !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(p.accountId))) fail('The account is not valid.');
      label(p.name); if (typeof p.variant !== 'string' || !/^(VLESS|VMess|Trojan|Shadowsocks)-(WS|HTTPUpgrade|gRPC|XHTTP)(-Stream)?(-TLS)?$/.test(p.variant)) fail('Config type is not valid.');
      for (const k of ['server', 'sni', 'host']) { if (typeof p[k] !== 'string') fail('The address is not valid.'); if (p[k]) host(p[k]); }
      if (p.port !== null) port(p.port);
      if (!fingerprints.includes(p.fingerprint)) fail('Fingerprint TLS is not valid.');
      if (typeof p.enabled !== 'boolean' || typeof p.path !== 'string') fail('Config setting is not valid.');
      if (p.path && (!/^\/[A-Za-z0-9/_.=@-]{1,180}$/.test(p.path) || p.path.includes('..') || ['/sub', '/assets', '/.well-known', '/todaysign-assets', '/' + this.config.panelPath.replace(/^\//, ''), '/health', '/healthz'].some(v => p.path === v || p.path.startsWith(v + '/')))) fail('The connection path must start with / and must not conflict with panel paths.');
      return p;
    }
    build(p, g) {
      this.validate(p);
      if (['PROXY', 'DIRECT', 'REJECT', 'Fastest', '⚡ Low Jitter', '🛡️ Auto Failover', '⚖️ High Speed Balance', 'direct', 'block', 'dns-out', '🛡️ Todaysign Panel', '⚡ Auto Select', '🛡️ Fast Fallback', '🟢 Direct', '🚫 Block'].includes(p.name)) fail('This name is reserved for outbound groups; choose another name.');
      const original = TransportSupport.nodes(g).find(n => n.type === p.variant);
      if (!original) fail('This protocol or transport is not enabled on the server or selected account.');
      if (p.path && !['ws', 'httpupgrade'].includes(original.transport) && p.path !== defaultPath) fail('A custom path is currently for WS and HTTPUpgrade can be built; gRPC and XHTTP use the server active path.');
      if (p.variant.startsWith('Shadowsocks') && p.server && p.server !== g.host && !p.host) fail('For Shadowsocks with an alternate address, Host enter the server too.');
      const copy = Object.assign(Object.create(Object.getPrototypeOf(g)), g);
      copy.host = p.server || g.host; copy.port = p.port || g.port;
      copy.tlsOpt = { ...g.tlsOpt, sni: p.sni || g.tlsOpt.sni, wsHost: p.host || g.tlsOpt.wsHost, fp: p.fingerprint };
      copy.wsPath = p.path || defaultPath;
      copy.customWsHost = p.host || (original.tls ? g.tlsOpt.wsHost : g.host);
      const n = TransportSupport.nodes(copy).find(n => n.type === p.variant); n.name = p.name; n.customId = p.id || null;
      if (n.uri.startsWith('vmess://')) { const v = JSON.parse(Buffer.from(n.uri.slice(8), 'base64').toString()); v.ps = p.name; n.uri = 'vmess://' + Buffer.from(JSON.stringify(v)).toString('base64'); }
      else n.uri = n.uri.split('#')[0] + '#' + encodeURIComponent(p.name);
      if (n.clash) n.clash.name = p.name;
      for (const ob of n.singboxOutbound || []) ob.tag = p.name;
      if (n.singboxOutbound) n.singboxJson = JSON.stringify(n.singboxOutbound, null, 2);
      n.xrayJson = JSON.stringify(fromUri(n.uri, p.name), null, 2);
      n.xrayFragmentJson = JSON.stringify(fragmentProfile(n.uri, p.name), null, 2);
      return n;
    }
    nodes(g) {
      if (this.loadError) return [];
      const id = g.config.profileAccountId || 'shared';
      return this.profiles.filter(p => p.accountId === id && p.enabled).flatMap(p => { try { return [this.build(p, g)]; } catch { return []; } });
    }
    options(g) { return TransportSupport.nodes(g).map(n => ({ value: n.type, protocol: n.protocol, transport: n.transport, tls: n.tls })); }
    fields(input, accountId) {
      const keys = ['accountId', 'name', 'variant', 'server', 'port', 'sni', 'host', 'path', 'fingerprint', 'enabled', 'revision'];
      if (!input || Object.keys(input).some(k => !keys.includes(k))) fail('Unknown setting in config.');
      if (accountId && input.accountId !== accountId) fail('Only your own account configs can be changed.', 403);
      return this.validate({ accountId: input.accountId, name: input.name, variant: input.variant, server: input.server || '', port: input.port ?? null, sni: input.sni || '', host: input.host || '', path: input.path || '', fingerprint: input.fingerprint ?? 'chrome', enabled: input.enabled ?? true });
    }
    save(input, resolvedHost, scope, id) {
      this.available(); const old = id && this.profiles.find(p => p.id === id);
      if (id && (!old || (scope && old.accountId !== scope))) fail('Config not found.', 404);
      if (old && old.revision !== input.revision) fail('The config changed; refresh the list.', 409);
      const p = this.fields(input, scope); this.build(p, this.generator(p.accountId, resolvedHost, false));
      if (this.generator(p.accountId,resolvedHost,false).getAllNodes({compat:'full'}).some(n=>!n.customId&&n.name===p.name)) fail('Name duplicates an automatic config; choose another name.',409);
      p.id = id || crypto.randomUUID(); p.revision = (old?.revision || 0) + 1;
      if (this.profiles.some(x => x.id !== id && x.accountId === p.accountId && x.name === p.name)) fail('Config name is duplicated in this account.', 409);
      this.persist(id ? this.profiles.map(x => x.id === id ? p : x) : [...this.profiles, p]); return p;
    }
    remove(id, revision, scope) {
      this.available(); const old = this.profiles.find(p => p.id === id);
      if (!old || (scope && old.accountId !== scope)) fail('Config not found.', 404);
      if (old.revision !== revision) fail('The config changed; refresh the list.', 409);
      this.persist(this.profiles.filter(p => p.id !== id));
    }
    pathAccounts(p) {
      if (p === defaultPath) return undefined;
      return new Set(this.profiles.filter(c => c.enabled && (c.path || defaultPath) === p && /-(WS|HTTPUpgrade)/.test(c.variant)).map(c => c.accountId));
    }
    smartPresets() {
      return [
        { id: 'all', title: 'All operators (smart mix)', ports: [443, 2053, 2083, 2087, 2096, 8443], fingerprints: ['chrome', 'firefox', 'safari', 'edge', 'ios', 'android', 'random', 'randomized'], paths: ['', '/api/v1/stream', '/ws/live', '/cdn/sync', '/chat/events', '/media/chunk', '/static/push', '/graphql/ws'], prefer: ['VLESS-WS-TLS', 'Trojan-WS-TLS', 'VMess-WS-TLS', 'VLESS-XHTTP-TLS'] },
        { id: 'mci', title: 'MCI (MCI · anti- DPI)', ports: [443, 2053, 8443], fingerprints: ['chrome', 'ios', 'safari', 'randomized'], paths: ['', '/api/v1/stream', '/cdn/sync', '/static/push', '/media/chunk'], prefer: ['VLESS-WS-TLS', 'VLESS-XHTTP-TLS', 'Trojan-WS-TLS', 'VMess-WS-TLS'] },
        { id: 'irancell', title: 'Irancell and Rightel (0-RTT low ping)', ports: [443, 2083, 2096, 8443], fingerprints: ['firefox', 'android', 'chrome', 'edge', 'random'], paths: ['', '/ws/live', '/chat/events', '/graphql/ws', '/api/v1/stream'], prefer: ['VLESS-WS-TLS', 'Trojan-WS-TLS', 'VMess-WS-TLS', 'VLESS-XHTTP-TLS'] },
        { id: 'fixed', title: 'Fixed internet (Mokhaberat / Shatel / Asiatic)', ports: [443, 2053, 2083, 2087, 2096, 8443], fingerprints: ['chrome', 'firefox', 'edge', 'safari', 'randomized'], paths: ['', '/cdn/sync', '/static/push', '/api/v1/stream', '/ws/live'], prefer: ['Trojan-WS-TLS', 'VLESS-WS-TLS', 'VLESS-XHTTP-TLS', 'VMess-WS-TLS'] },
        { id: 'gaming', title: 'Gaming and calls (lowest ping and jitter)', ports: [443, 8443], fingerprints: ['chrome', 'firefox'], paths: ['', '/ws/live'], prefer: ['VLESS-WS-TLS', 'Trojan-WS-TLS'] }
      ];
    }
    smartGenerate(input, resolvedHost, verifiedIps = []) {
      this.available();
      const accountId = typeof input?.accountId === 'string' && input.accountId ? input.accountId : 'shared';
      const g = this.generator(accountId, resolvedHost, false);
      const availableOptions = this.options(g);
      if (!availableOptions.length) fail('No active protocol was found to build a config.');
      const presets = this.smartPresets();
      const preset = presets.find(x => x.id === input?.isp) || presets[0];
      const count = Math.min(1000, Math.max(1, Number.isInteger(input?.count) ? input.count : 300));
      const replaceBatch = input?.replaceBatch !== false;
      const tlsActive = availableOptions.some(o => o.tls);
      const activeVariants = preset.prefer.map(v => availableOptions.find(o => o.value === v || o.value === v.replace(/-TLS$/, ''))).filter(Boolean);
      const chosenVariants = activeVariants.length ? activeVariants : availableOptions;
      const sniHost = tlsActive ? (g.tlsOpt?.sni || this.config.domain || '') : '';
      const wsHost = tlsActive ? (g.tlsOpt?.wsHost || sniHost) : '';
      const ips = (Array.isArray(verifiedIps) && verifiedIps.length ? verifiedIps : [g.host]).filter(Boolean);
      const ports = tlsActive ? preset.ports : [g.port];
      const kept = this.profiles.filter(p => p.accountId !== accountId || (!replaceBatch || !/^(?:CF #|⚡ IR-)/.test(p.name)));
      const existingNames = new Set([
        ...g.getAllNodes({ compat: 'full' }).filter(n => !n.customId).map(n => n.name),
        ...kept.filter(p => p.accountId === accountId).map(p => p.name)
      ]);
      const tagMap = {
        'VLESS-WS-TLS': 'VLESS-WS', 'VLESS-HTTPUpgrade-TLS': 'VLESS-HU',
        'VLESS-XHTTP-Stream-TLS': 'VLESS-XHTTP-S', 'VLESS-XHTTP-TLS': 'VLESS-XHTTP',
        'VMess-WS-TLS': 'VMess-WS', 'VMess-HTTPUpgrade-TLS': 'VMess-HU',
        'Trojan-WS-TLS': 'Trojan-WS', 'Trojan-HTTPUpgrade-TLS': 'Trojan-HU'
      };
      const ispTag = { all: 'ALL', mci: 'MCI', irancell: 'MTN', fixed: 'ADSL', gaming: 'GAME' }[preset.id] || 'IR';
      const created = [];
      for (let i = 0; i < count; i++) {
        const ip = ips[i % ips.length];
        const opt = chosenVariants[i % chosenVariants.length];
        const portNum = ports[Math.floor(i / chosenVariants.length) % ports.length];
        const fp = opt.tls ? preset.fingerprints[i % preset.fingerprints.length] : '';
        const supportsPath = ['ws', 'httpupgrade'].includes(opt.transport);
        const customPath = supportsPath ? preset.paths[Math.floor(i / (chosenVariants.length * 2)) % preset.paths.length] : '';
        const shortProto = tagMap[opt.value] || opt.value;
        let idx = i + 1;
        let name = `⚡ IR-${ispTag} #${String(idx).padStart(3, '0')} · ${shortProto} · ${portNum}`;
        while (existingNames.has(name)) {
          idx++;
          name = `⚡ IR-${ispTag} #${String(idx).padStart(3, '0')} · ${shortProto} · ${portNum}`;
        }
        existingNames.add(name);
        const profile = this.validate({
          accountId,
          name: name.slice(0, 80),
          variant: opt.value,
          server: ip === g.host ? '' : ip,
          port: portNum,
          sni: opt.tls ? sniHost : '',
          host: opt.tls ? wsHost : '',
          path: customPath,
          fingerprint: fp,
          enabled: true
        });
        profile.id = crypto.randomUUID();
        profile.revision = 1;
        created.push(profile);
      }
      this.persist([...kept, ...created]);
      return { added: created.length, totalAccountProfiles: kept.filter(p => p.accountId === accountId).length + created.length, preset: preset.id, ipsUsed: ips.length };
    }
    bulkClear(accountId = 'shared', onlySmart = false) {
      this.available();
      const before = this.profiles.length;
      const next = this.profiles.filter(p => p.accountId !== accountId || (onlySmart && !/^(?:CF #|⚡ IR-)/.test(p.name)));
      this.persist(next);
      return { removed: before - next.length, remaining: next.filter(p => p.accountId === accountId).length };
    }
    egressConfig(ob, listenPort) { return { log: { loglevel: 'warning' }, inbounds: [{ listen: '127.0.0.1', port: listenPort, protocol: 'socks', settings: { auth: 'noauth', udp: true } }], outbounds: [ob] }; }
    async checkEgress(input, name, enabled, binary) {
      if (typeof enabled !== 'boolean') fail('Status Outbound is not valid.');
      if (!enabled) return { enabled: false };
      name = label(name); const ob = outbound(input);
      const targets = ob.settings.vnext || ob.settings.servers;
      if (!Array.isArray(targets) || targets.length !== 1) fail('One independent outbound server is required.');
      const destination = host(targets[0].address), destinationPort = port(targets[0].port);
      if (['localhost', '0.0.0.0', '::', '::1'].includes(destination) || /^127\./.test(destination) || ([this.config.domain, this.stateManager.state.publicHost].includes(destination) && destinationPort === this.config.publicPort)) fail('The outbound server must not loop back to this panel.');
      const file = path.join(this.config.paths.dataDir, 'egress-check-' + crypto.randomBytes(6).toString('hex') + '.json');
      try {
        fs.writeFileSync(file, JSON.stringify(this.egressConfig(ob, 10808)), { mode: 0o600 });
        await new Promise((resolve, reject) => execFile(binary, ['run', '-test', '-c', file], { windowsHide: true, timeout: 15000, maxBuffer: 262144 }, error => error ? reject(Object.assign(new Error('Outbound by Xray was not accepted; check the settings and core version.'), { status: 400 })) : resolve()));
      } finally { try { fs.unlinkSync(file); } catch {} }
      return { enabled: true, name, input: input.trim() };
    }
    async startEgress() {
      if (!this.egress.enabled || this.loadError) return;
      const listener = net.createServer(); await new Promise((r, j) => { listener.once('error', j); listener.listen(0, '127.0.0.1', r); });
      this.egressPort = listener.address().port; await new Promise(r => listener.close(r));
      const file = path.join(this.config.paths.dataDir, 'egress-runtime.json'); this.egressFile = file;
      fs.writeFileSync(file, JSON.stringify(this.egressConfig(outbound(this.egress.input), this.egressPort)), { mode: 0o600 });
      await new Promise((r, j) => execFile(this.config.paths.xrayBin, ['run', '-test', '-c', file], { windowsHide: true, timeout: 15000 }, error => error ? j(error) : r()));
      this.launchEgress();
    }
    launchEgress() {
      if (this.stopped) return;
      const child = this.egressProcess = spawn(this.config.paths.xrayBin, ['run', '-c', this.egressFile], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      child.stderr.on('data', () => {});
      const failed = () => { if (this.stopped || this.egressProcess !== child) return; clearTimeout(this.egressRetry); this.egressRetry = setTimeout(() => this.launchEgress(), 3000); this.egressRetry.unref(); };
      child.on('error', failed); child.on('exit', failed);
    }
    stop() { this.stopped = true; clearTimeout(this.egressRetry); this.egressProcess?.kill(); }
  }
  return { Studio, fromUri, fragmentProfile, outbound, singboxRoute, fingerprints };
}
module.exports = createConfigStudio;
