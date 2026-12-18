function createTunnelGateway({ TodaysignTraffic }) {
  const crypto = require('crypto'), net = require('net');
  const { Transform } = require('stream');
  const { WebSocketServer, createWebSocketStream } = require('ws');
  const { performance } = require('perf_hooks');
  const tunnelPath = '/Telegram=@TodaysignVPN';
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
    return n >>> 0;
  });
  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const b of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ b) & 255];
    return (crc ^ 0xffffffff) >>> 0;
  }
  function vmessKey(uuid) {
    const commandKey = crypto.createHash('md5').update(Buffer.from(uuid.replaceAll('-', ''), 'hex'))
      .update('c48619fe-8f02-49e0-b9e9-edf763e17e21').digest();
    const inner = data => crypto.createHmac('sha256', 'VMess AEAD KDF').update(data).digest();
    const salt = Buffer.from('AES Auth ID Encryption');
    const ipad = Buffer.alloc(64, 0x36), opad = Buffer.alloc(64, 0x5c);
    for (let i = 0; i < salt.length; i++) { ipad[i] ^= salt[i]; opad[i] ^= salt[i]; }
    return inner(Buffer.concat([opad, inner(Buffer.concat([ipad, commandKey]))])).subarray(0, 16);
  }
  function ssKey(password) {
    let previous = Buffer.alloc(0), key = Buffer.alloc(0);
    while (key.length < 32) {
      previous = crypto.createHash('md5').update(previous).update(password).digest();
      key = Buffer.concat([key, previous]);
    }
    return key.subarray(0, 32);
  }
  class TunnelGateway {
    constructor(config, ports) {
      this.config = config; this.ports = ports; this.keys = new Map();
      this.wss = new WebSocketServer({ noServer: true, clientTracking: false, perMessageDeflate: false, maxPayload: 1024 * 1024 });
    }
    candidates() {
      const manager = this.config.userManager, list = [];
      const uuid = manager?.stateManager.state.uuid || this.config.uuid;
      if (uuid) list.push({ uuid, shared: true, password: manager?.stateManager.state.shadowsocksPassword || this.config.shadowsocks.password });
      if (manager && !manager.loadError && manager.running && !manager.stopped) {
        for (const u of manager.users) if (manager.permitted(u)) list.push({ uuid: u.uuid, id: u.id, password: u.uuid });
      }
      const current = new Set(list.map(c => c.uuid));
      for (const key of this.keys.keys()) if (!current.has(key)) this.keys.delete(key);
      for (const c of list) {
        if (!this.keys.has(c.uuid)) this.keys.set(c.uuid, {
          uuid: Buffer.from(c.uuid.replaceAll('-', ''), 'hex'), vmess: vmessKey(c.uuid),
          trojan: Buffer.from(crypto.createHash('sha224').update(c.uuid).digest('hex')),
          ss: ssKey(c.password || c.uuid)
        });
        c.keys = this.keys.get(c.uuid);
      }
      return list;
    }
    target(candidate, protocol) {
      if (candidate.shared) {
        const key = {vless:'vlessWs',vmess:'vmessWs',trojan:'trojanWs',shadowsocks:'shadowsocks'}[protocol];
        return this.ports[key] ? { ...candidate, protocol, port: this.ports[key] } : null;
      }
      const manager = this.config.userManager;
      const user = manager.users.find(u => u.id === candidate.id);
      const target = manager.targets.get(candidate.id)?.[protocol];
      return user && user.uuid === candidate.uuid && manager.permitted(user) && user.protocols.includes(protocol) && target
        ? { ...candidate, ...target, protocol } : null;
    }
    identify(bytes, candidates) {
      if (bytes.length >= 58 && bytes[56] === 13 && bytes[57] === 10) {
        const candidate = candidates.find(c => c.keys.trojan.equals(bytes.subarray(0, 56)));
        if (candidate) return this.target(candidate, 'trojan');
      }
      if (bytes.length >= 17 && bytes[0] === 0) {
        const candidate = candidates.find(c => c.keys.uuid.equals(bytes.subarray(1, 17)));
        if (candidate) return this.target(candidate, 'vless');
      }
      if (bytes.length >= 16) {
        for (const c of candidates) {
          const decipher = crypto.createDecipheriv('aes-128-ecb', c.keys.vmess, null); decipher.setAutoPadding(false);
          const auth = decipher.update(bytes.subarray(0, 16));
          const timestamp = Number(auth.readBigUInt64BE(0));
          if (Math.abs(timestamp - Date.now() / 1000) <= 120 && auth.readUInt32BE(12) === crc32(auth.subarray(0, 12))) {
            return this.target(c, 'vmess');
          }
        }
      }
      if (bytes.length >= 50) {
        for (const c of candidates) {
          if (!this.target(c, 'shadowsocks')) continue;
          try {
            const key = crypto.hkdfSync('sha1', c.keys.ss, bytes.subarray(0,32), 'ss-subkey', 32);
            const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.alloc(12));
            decipher.setAuthTag(bytes.subarray(34,50));
            const length = Buffer.concat([decipher.update(bytes.subarray(32,34)),decipher.final()]).readUInt16BE();
            if (length > 0 && length <= 0x3fff) return this.target(c, 'shadowsocks');
          } catch {}
        }
      }
      return null;
    }
    accept(stream, transport, tls = false, head = Buffer.alloc(0), accounts, options = {}) {
      stream.on('error', () => stream.destroy());
      const timer = setTimeout(() => stream.destroy(), 10000); timer.unref();
      stream.once('close', () => clearTimeout(timer));
      const candidates = this.candidates().filter(c=>!accounts||accounts.has(c.shared?'shared':c.id));
      let initial = Buffer.alloc(0);
      const sniff = chunk => {
        if (initial.length + chunk.length > 128 * 1024) { stream.destroy(); return; }
        initial = Buffer.concat([initial, chunk]);
        if (initial.length < 16) return;
        const target = this.identify(initial, candidates);
        if (!target) {
          if (initial.length < 58) return;
          // No plaintext protocol matched: this is a VLESS Encryption
          // stream (ciphertext, no sniffable UUID) or garbage. Hand it to
          // the local Xray decryptor, which authenticates and routes it
          // back into accept() as plain VLESS via the re-entry listener.
          stream.pause(); stream.removeListener('data', sniff); clearTimeout(timer);
          if (options.decryptor !== false && this.config.vlessEncryptionActive && this.ports.vlessDecryptor) this.relayDecryptor(stream, initial);
          else stream.destroy();
          return;
        }
        stream.pause(); stream.removeListener('data', sniff); clearTimeout(timer);
        this.relay(stream, initial, target, tls, transport);
      };
      stream.on('data', sniff);
      if (head.length) sniff(head);
    }

    relayDecryptor(stream, initial) {
      const backend = net.connect({ port: this.ports.vlessDecryptor, host: '127.0.0.1', noDelay: true });
      let closed = false;
      const close = () => { if (closed) return; closed = true; stream.destroy(); backend.destroy(); };
      stream.on('error', close); backend.on('error', close);
      stream.once('close', close);
      backend.once('close', () => { if (!backend.readableEnded) close(); });
      backend.setTimeout(10000, close);
      backend.once('connect', () => {
        if (closed) return;
        backend.setTimeout(0); backend.setNoDelay(true); backend.setKeepAlive(true, 10000);
        // Not metered here: the decrypted stream re-enters the gateway and
        // is metered/charged there, exactly like a plain connection.
        backend.pipe(stream);
        backend.write(initial); stream.pipe(backend); stream.resume();
      });
    }
    ensureReentryPort() {
      if (this.reentryPort) return Promise.resolve(this.reentryPort);
      if (!this.reentryPromise) {
        this.reentryPromise = new Promise((resolve, reject) => {
          const server = net.createServer(socket => {
            socket.setNoDelay(true); socket.setKeepAlive(true, 15000);
            this.accept(socket, 'Encryption', false, Buffer.alloc(0), undefined, { decryptor: false });
          });
          server.once('error', reject);
          server.listen(0, '127.0.0.1', () => {
            this.reentryServer = server;
            this.reentryPort = server.address().port;
            resolve(this.reentryPort);
          });
        });
      }
      return this.reentryPromise;
    }
    handleUpgrade(req, socket, head) {
      let pathname;
      try { pathname = decodeURIComponent(String(req.url || '').split('?')[0]); } catch { pathname = ''; }
      const accounts = this.config.configStudio?.pathAccounts(pathname);
      let earlyData = Buffer.alloc(0);
      const rawProto = req.headers['sec-websocket-protocol'];
      if (rawProto !== undefined) {
        const token = String(rawProto).trim();
        if (!/^[A-Za-z0-9+/=_-]{16,5600}$/.test(token)) {
          socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return;
        }
        try {
          const normalized = token.replace(/-/g, '+').replace(/_/g, '/');
          const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
          earlyData = Buffer.from(padded, 'base64');
        } catch { earlyData = Buffer.alloc(0); }
        if (!earlyData.length || earlyData.length > 4096) {
          socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return;
        }
        delete req.headers['sec-websocket-protocol'];
      }
      if (pathname !== tunnelPath && !accounts?.size) {
        socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return;
      }
      socket.setTimeout(0); socket.setNoDelay(true); socket.setKeepAlive(true, 15000);
      if (!req.headers['sec-websocket-key']) {
        if (req.method !== 'GET' || String(req.headers.upgrade).toLowerCase() !== 'websocket') { socket.destroy(); return; }
        socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: upgrade\r\nUpgrade: websocket\r\n\r\n');
        this.accept(socket, 'HTTPUpgrade', Boolean(req.socket.encrypted), head, accounts);
        return;
      }
      const handleWs = ws => {
        const stream = createWebSocketStream(ws, { highWaterMark: 65536 });
        this.watchHeartbeat(ws);
        stream.on('error', () => stream.destroy());
        ws.on('message', (_, binary) => { if (!binary) stream.destroy(); });
        this.accept(stream, 'WS', Boolean(req.socket.encrypted), earlyData, accounts);
      };
      if (earlyData.length) { this.wss.handleUpgrade(req, socket, head, handleWs); return; }
      // Xray's HTTPUpgrade client sends a WebSocket-style handshake and then
      // a raw stream (no WS frames), indistinguishable from WS until the
      // first bytes arrive. Answer 101 ourselves, peek at the first chunk,
      // then hand WS frames to the ws library or treat the socket as a raw
      // HTTPUpgrade stream. (Panel WS links carry early data and take the
      // unchanged path above.)
      const digest = crypto.createHash('sha1')
        .update(String(req.headers['sec-websocket-key']) + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
        .digest('base64');
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + digest + '\r\n\r\n');
      let peeked = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
      const timer = setTimeout(() => socket.destroy(), 10000); timer.unref();
      const decide = () => {
        if (peeked.length < 2) return;
        clearTimeout(timer);
        socket.removeListener('data', onData);
        const isFrame = (peeked[0] & 0x70) === 0 && [1, 2, 8, 9, 10].includes(peeked[0] & 0x0f) && (peeked[1] & 0x80) !== 0;
        if (!isFrame) {
          this.accept(socket, 'HTTPUpgrade', Boolean(req.socket.encrypted), peeked, accounts);
          return;
        }
        try {
          const WsClass = this.wss.options.WebSocket;
          const ws = new WsClass(null, undefined, this.wss.options);
          if (typeof ws.setSocket !== 'function') throw new Error('ws setSocket unavailable');
          ws.setSocket(socket, peeked, { maxPayload: 1024 * 1024 });
          handleWs(ws);
        } catch { socket.destroy(); }
      };
      const onData = chunk => { peeked = Buffer.concat([peeked, chunk]); decide(); };
      socket.on('error', () => { clearTimeout(timer); socket.destroy(); });
      if (peeked.length >= 2) decide();
      else socket.on('data', onData);
    }
    watchHeartbeat(ws) {
      let missed = 0, lastTick = performance.now();
      const active = () => { missed = 0; };
      ws.on('pong',active); ws.on('message',active);
      const timer = setInterval(() => {
        if (ws.readyState !== 1) return;
        const now = performance.now();
        if (now - lastTick > 40000) missed = 0;
        lastTick = now;
        if (missed >= 2) { ws.terminate(); return; }
        missed++; ws.ping();
      },25000);
      timer.unref();
      ws.once('close',() => { clearInterval(timer); ws.removeListener('pong',active); ws.removeListener('message',active); });
    }
    relay(stream, initial, target, tls, transport = 'WS') {
      const manager = this.config.userManager, transforms = [];
      const label = {vless:'VLESS',vmess:'VMess',trojan:'Trojan',shadowsocks:'Shadowsocks'}[target.protocol] + '-' + transport + (tls ? '-TLS' : '');
      let done = () => {};
      const backend = net.connect({ port: target.port, host: '127.0.0.1', noDelay: true });
      let closed = false;
      const connection = { generation: target.generation, close() {
        if (closed) return; closed = true;
        stream.destroy(); backend.destroy(); transforms.forEach(t => t.destroy()); done();
        if (!target.shared) { manager.connections.get(target.id)?.delete(connection); manager.retire(); }
      } };
      if (!target.shared) {
        if (!manager.connections.has(target.id)) manager.connections.set(target.id, new Set());
        manager.connections.get(target.id).add(connection);
      }
      const meter = direction => new Transform({ highWaterMark: 65536, transform(chunk, _, callback) {
        const user = target.shared ? null : manager.users.find(u => u.id === target.id);
        const allowed = target.shared ? chunk.length
          : user?.uuid === target.uuid && user.protocols.includes(target.protocol) ? manager.charge(target.id, direction, chunk.length) : 0;
        if (!allowed) { callback(new Error('Connection no longer permitted')); connection.close(); return; }
        TodaysignTraffic.add(label, direction === 'up' ? allowed : 0, direction === 'down' ? allowed : 0);
        callback(null, chunk.subarray(0, allowed));
        if (allowed < chunk.length) setImmediate(() => connection.close());
      } });
      const up = meter('up'), down = meter('down'); transforms.push(up, down);
      for (const s of [stream, backend, up, down]) s.on('error', () => connection.close());
      stream.once('close', () => connection.close());
      backend.once('close', () => { if (!backend.readableEnded) connection.close(); });
      backend.setTimeout(10000, () => connection.close());
      backend.once('connect', () => {
        if (closed) return;
        backend.setTimeout(0); backend.setNoDelay(true); backend.setKeepAlive(true, 10000);
        if (!this.target(target, target.protocol)) { connection.close(); return; }
        done = TodaysignTraffic.open(label,target.shared ? 'shared' : target.id);
        up.pipe(backend); backend.pipe(down).pipe(stream);
        up.write(initial); stream.pipe(up); stream.resume();
      });
    }
  }
  TunnelGateway.path = tunnelPath;
  return TunnelGateway;
}
module.exports = createTunnelGateway;
