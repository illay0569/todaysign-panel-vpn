function createTransportSupport({ Logger }) {
  const fs = require('fs'), path = require('path'), net = require('net');
  const { spawn, execFile } = require('child_process');
  const crypto = require('crypto');
  const variants = [
    ['vless','xhttp',false,'vlessXhttpStream','stream-up'],
    ['vless','httpupgrade',false,'vlessHttpUpgrade'],
    ['vmess','httpupgrade',false,'vmessHttpUpgrade'],
    ['vless','xhttp',false,'vlessXhttp','packet-up'],
    ['shadowsocks','ws',false,'shadowsocks'],
    ['vless','ws',false,'vlessWs'],
    ['vmess','ws',false,'vmessWs'],
    ['trojan','ws',false,'trojanWs'],
    ['trojan','httpupgrade',false,'trojanHttpUpgrade'],
    ['vmess','grpc',false,'vmessGrpc'],
    ['trojan','grpc',false,'trojanGrpc'],
    ['vless','grpc',false,'vlessGrpc']
  ];
  function nodes(g) {
    const result = [], host = g.host.replace(/^\[|\]$/g,''), address = net.isIP(host) === 6 ? '['+host+']' : host;
    for (const [protocol, transport, nativeTls, flag, mode] of variants) {
      if (!g.config.enable[flag]) continue;
      // Behind a provider TLS edge (panel itself plain HTTP) gRPC and
      // Shadowsocks-WS stay hidden: gRPC needs HTTP/2 end-to-end to the
      // gateway, which an HTTP/1.1 reverse-proxy upstream cannot carry
      // (the panel's own TLS frontend handles gRPC only when it
      // terminates TLS itself), and the SS v2ray-plugin link has no TLS
      // variant here. WS/HTTPUpgrade/XHTTP carry TLS to the edge instead.
      if (g.edgeTls && (transport === 'grpc' || protocol === 'shadowsocks')) continue;
      if (['grpc','xhttp'].includes(transport) && !g.config.transportState?.[transport]) continue;
      const tls = nativeTls || g.edgeTls;
      const kind = {vless:'VLESS',vmess:'VMess',trojan:'Trojan',shadowsocks:'Shadowsocks'}[protocol];
      const type = kind + '-' + {ws:'WS',httpupgrade:'HTTPUpgrade',grpc:'gRPC',xhttp:'XHTTP'}[transport] + (mode==='stream-up'?'-Stream':'') + (tls?'-TLS':'');
      const name = type, wsHost = g.customWsHost || (tls ? g.tlsOpt.wsHost : host);
      const alpn = [transport === 'grpc' || (transport==='xhttp'&&tls) ? 'h2' : 'http/1.1'];
      const password = protocol === 'shadowsocks' ? (g.state.shadowsocksPassword || g.state.uuid) : g.state.uuid;
      // VLESS Encryption (mlkem768x25519plus) for plain/no-TLS VLESS only:
      // current Xray clients refuse plain VLESS to a public address. TLS
      // variants keep encryption=none (TLS already protects them and
      // sing-box clients keep working). The sing-box outbound below stays
      // plain on purpose: sing-box has no VLESS Encryption support, and
      // the gateway still accepts plain VLESS for those clients.
      const vlessEncryption = protocol === 'vless' && !tls && g.config.vlessEncryption !== false && g.config.vlessEncryptionActive !== false && typeof g.state.vlessEncryption === 'string' && g.state.vlessEncryption.startsWith('mlkem768x25519plus.') ? g.state.vlessEncryption : '';
      const ob = {type:protocol,tag:name,server:host,server_port:g.port,connect_timeout:'8s'};
      const clash = {name,type:protocol === 'shadowsocks'?'ss':protocol,server:host,port:g.port,udp:true};
      if (['vless','vmess'].includes(protocol)) { ob.uuid=g.state.uuid;clash.uuid=g.state.uuid; }
      else { ob.password=password;clash.password=password; }
      if (protocol === 'vmess') { ob.security='auto';ob.alter_id=0;clash.cipher='auto';clash.alterId=0; }
      if (vlessEncryption) clash.encryption = vlessEncryption;
      if (tls) {
        ob.tls={...g._sbTls(),alpn};g._clashTls(clash,protocol==='trojan'?'sni':'servername');clash.alpn=alpn;
      } else clash.tls=false;
      const useEarlyData = transport === 'ws' && protocol !== 'shadowsocks' && g.config.wsEarlyData !== false;
      const uriWsPath = useEarlyData && !String(g.wsPath).includes('?') ? g.wsPath + '?ed=2048' : g.wsPath;
      if (transport === 'grpc') {
        ob.transport={type:'grpc',service_name:g.grpcService,idle_timeout:'15s',ping_timeout:'15s'};clash.network='grpc';clash['grpc-opts']={'grpc-service-name':g.grpcService};
      } else {
        ob.transport={type:transport,path:g.wsPath,...(transport==='httpupgrade'?{host:wsHost}:{headers:{Host:wsHost},...(useEarlyData?{max_early_data:2048,early_data_header_name:'Sec-WebSocket-Protocol'}:{})})};
        clash.network=transport;clash['ws-opts']={path:g.wsPath,headers:{Host:wsHost},...(useEarlyData?{'max-early-data':2048,'early-data-header-name':'Sec-WebSocket-Protocol'}:{})};
      }
      let uri;
      if (protocol === 'vmess') {
        uri='vmess://'+Buffer.from(JSON.stringify({v:'2',ps:name,add:host,port:String(g.port),id:g.state.uuid,aid:'0',scy:'auto',net:transport,type:transport==='grpc'?'gun':'none',host:wsHost,path:transport==='grpc'?g.grpcService:(transport==='ws'?uriWsPath:g.wsPath),tls:tls?'tls':'',...(tls?{sni:g.tlsOpt.sni,alpn:alpn.join(','),fp:g.tlsOpt.fp,insecure:g.insecure?'1':'0'}:{})})).toString('base64');
      } else if (protocol === 'shadowsocks') {
        const opts='mode=websocket;host='+wsHost+';path='+g.wsPath+';mux=0';
        uri='ss://'+Buffer.from('aes-256-gcm:'+password).toString('base64url')+'@'+address+':'+g.port+'?plugin='+encodeURIComponent('v2ray-plugin;'+opts)+'#'+encodeURIComponent(name);
        delete ob.transport;delete ob.tls;ob.method='aes-256-gcm';ob.plugin='v2ray-plugin';ob.plugin_opts=opts;
        delete clash.network;delete clash['ws-opts'];delete clash.tls;clash.cipher='aes-256-gcm';clash.plugin='v2ray-plugin';
        clash['plugin-opts']={mode:'websocket',tls:false,host:wsHost,path:g.wsPath,mux:false};
      } else {
        const q=new URLSearchParams({...(protocol==='vless'?{encryption:vlessEncryption||'none'}:{}),security:tls?'tls':'none',type:transport});
        if (tls) {q.set('sni',g.tlsOpt.sni);q.set('alpn',alpn.join(','));if(g.tlsOpt.fp)q.set('fp',g.tlsOpt.fp);if(g.insecure){q.set('insecure','1');q.set('allowInsecure','1');}}
        if (transport==='grpc') {q.set('serviceName',g.grpcService);q.set('mode','gun');}
        else {q.set('host',wsHost);q.set('path',transport==='ws'?uriWsPath:g.wsPath);if(transport==='xhttp')q.set('mode',mode);}
        uri=protocol+'://'+encodeURIComponent(password)+'@'+address+':'+g.port+'?'+q+'#'+encodeURIComponent(name);
      }
      result.push({name,type,protocol,transport,tls,mode,label:type,compat:true,uri,vlessEncryption:!!vlessEncryption,
        clash: transport==='httpupgrade'||transport==='xhttp'||(protocol==='trojan'&&!tls)?null:clash,
        singboxOutbound:transport==='xhttp'?undefined:[ob],
        singboxJson:transport==='xhttp'?undefined:JSON.stringify([ob],null,2)});
    }
    return result;
  }
  function forClient(nodes, userAgent, client = '') {
    if (client==='streisand' || (client!=='v2rayng'&&/streisand/i.test(userAgent))) return nodes.filter(n=>['ws','grpc'].includes(n.transport)&&n.protocol!=='shadowsocks'&&(n.protocol!=='trojan'||n.tls));
    if (client==='v2rayng' || /v2rayng/i.test(userAgent)) return nodes.filter(n=>n.protocol!=='shadowsocks');
    if (/hiddify/i.test(userAgent)) return nodes.filter(n=>n.transport!=='xhttp'&&n.protocol!=='shadowsocks');
    return nodes;
  }
  async function tlsFrontend(config, gateway, handler, certs) {
    const http=require('http'), http2=require('http2');
    const panel=http.createServer(handler),panelPort=await listen(panel),sessions=new Set(),sockets=new Set();
    const server=http2.createSecureServer({...certs,allowHTTP1:true},(req,res)=>{
      if(req.httpVersionMajor!==2){handler(req,res);return;}
      const headers=Object.fromEntries(Object.entries(req.headers).filter(([k])=>!k.startsWith(':')&&k!=='connection'));
      headers.host=req.headers[':authority']||'localhost';
      headers['x-forwarded-proto']='https';
      let upstream;
      let pathname;try{pathname=decodeURIComponent(String(req.url).split('?')[0]);}catch{pathname='';}
      const isGrpc=String(req.headers['content-type']||'').startsWith('application/grpc') && /^\/Telegram=@TodaysignVPN\/(?:Tun|TunMulti)$/.test(pathname);
      if(isGrpc) {
        const port=config.transportState?.grpc;
        if(!port){res.writeHead(503);res.end();return;}
        const session=req.stream.session;
        if(!session.todaysignUpstream||session.todaysignPort!==port||session.todaysignUpstream.destroyed){
          session.todaysignUpstream?.close();session.todaysignPort=port;
          session.todaysignUpstream=http2.connect('http://127.0.0.1:'+port);
          session.todaysignUpstream.on('error',()=>{if(!session.destroyed)session.destroy();});
        }
        upstream=session.todaysignUpstream.request({':path':req.url,':method':req.method,...headers});
        upstream.on('response',h=>{if(res.destroyed)return;res.writeHead(h[':status']||200,Object.fromEntries(Object.entries(h).filter(([k])=>!k.startsWith(':'))));upstream.pipe(res);});
        upstream.on('trailers',h=>{if(!res.destroyed)res.addTrailers(h);});
      } else {
        upstream=http.request({host:'127.0.0.1',port:panelPort,path:req.url,method:req.method,headers,agent:false},reply=>{
          const out=Object.fromEntries(Object.entries(reply.headers).filter(([k])=>!['connection','keep-alive','transfer-encoding','upgrade'].includes(k)));
          if(res.destroyed){reply.destroy();return;}
          res.writeHead(reply.statusCode,out);res.flushHeaders();reply.on('error',()=>res.destroy());reply.pipe(res);
        });
      }
      upstream.on('error',()=>{if(!res.headersSent){res.writeHead(502);res.end();}else res.destroy();});
      req.on('error',()=>upstream.destroy());req.pipe(upstream);
      res.on('close',()=>{if(!res.writableFinished)upstream.destroy();});
    });
    server.on('session',session=>{sessions.add(session);session.on('error',()=>{});session.on('close',()=>{sessions.delete(session);session.todaysignUpstream?.destroy();});});
    server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
    server.on('upgrade',(req,socket,head)=>gateway.handleUpgrade(req,socket,head));
    server.closeAllConnections=()=>{for(const s of sessions)s.destroy();for(const s of sockets)s.destroy();panel.closeAllConnections();panel.close();};
    server.on('close',()=>server.closeAllConnections());
    return server;
  }
  const listen = server => new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>resolve(server.address().port));});
  const freePort = async()=>{const server=net.createServer();const port=await listen(server);await new Promise(r=>server.close(r));return port;};
  class Bridge {
    constructor(config,gateway) {this.config=config;this.gateway=gateway;this.servers=[];this.sockets=new Set();config.transportState ||= {grpc:0,xhttp:0};}
    async start() {
      const state=this.config.transportState;
      state.grpc=0;state.xhttp=0;
      const inbounds=[],ports={};
      try {
        for(const network of ['grpc','xhttp']) {
          if(!variants.some(([,transport,,flag])=>transport===network&&this.config.enable[flag]))continue;
          const server=net.createServer(socket=>{this.sockets.add(socket);socket.once('close',()=>this.sockets.delete(socket));this.gateway.accept(socket,network==='grpc'?'gRPC':'XHTTP');});
          this.servers.push(server);const destination=await listen(server);const port=await freePort();ports[network]=port;
          inbounds.push({listen:'127.0.0.1',port,protocol:'dokodemo-door',tag:network,settings:{address:'127.0.0.1',port:destination,network:'tcp'},streamSettings:{network,security:'none',...(network==='grpc'?{grpcSettings:{serviceName:'Telegram=@TodaysignVPN'}}:{xhttpSettings:{path:'/Telegram=@TodaysignVPN',mode:'auto'}})}});
        }
        if(!inbounds.length)return false;
        this.file=path.join(this.config.paths.dataDir,'transports.json');
        fs.writeFileSync(this.file,JSON.stringify({log:{loglevel:'warning'},inbounds,outbounds:[{protocol:'freedom'}]}),{mode:0o600});
        await new Promise((resolve,reject)=>execFile(this.config.paths.xrayBin,['run','-test','-c',this.file],{windowsHide:true,timeout:15000,maxBuffer:262144},error=>error?reject(error):resolve()));
        this.process=spawn(this.config.paths.xrayBin,['run','-c',this.file],{windowsHide:true,stdio:['ignore','ignore','pipe']});
        this.process.stderr.on('data',()=>{});
        let failed=false;const failure=()=>{failed=true;state.grpc=0;state.xhttp=0;if(!this.stopped){Logger.warn('Transport engine stopped; gRPC and XHTTP subscriptions are temporarily hidden.');clearTimeout(this.retry);this.retry=setTimeout(()=>{this.cleanup();this.start();},5000);this.retry.unref();}};
        this.process.once('error',failure);this.process.once('exit',failure);
        for(const port of Object.values(ports)) {
          let ready=false;const deadline=Date.now()+10000;
          while(!ready&&!failed&&!this.stopped&&Date.now()<deadline) {
            ready=await new Promise(resolve=>{const s=net.connect(port,'127.0.0.1');const done=value=>{s.destroy();resolve(value);};s.setTimeout(300,()=>done(false));s.once('connect',()=>done(true));s.once('error',()=>done(false));});
            if(!ready)await new Promise(r=>setTimeout(r,50));
          }
          if(!ready)throw new Error('Transport listener did not become ready');
        }
        Object.assign(state,ports);Logger.success('gRPC and XHTTP transports ready.');return true;
      } catch(error) {Logger.warn('Additional transports unavailable: '+error.message.split('\n')[0]);this.cleanup();return false;}
    }
    cleanup() {if(this.process){this.process.removeAllListeners('exit');this.process.removeAllListeners('error');this.process.on('error',()=>{});this.process.kill();this.process=null;}for(const s of this.sockets)s.destroy();for(const s of this.servers)s.close();this.servers=[];this.config.transportState.grpc=0;this.config.transportState.xhttp=0;}
    stop() {this.stopped=true;clearTimeout(this.retry);this.cleanup();}
  }

  // ---- VLESS Encryption (mlkem768x25519plus) ----
  // Server half: settings.decryption on an Xray VLESS inbound.
  // Client half: encryption=... in share links / outbound user encryption.
  // `xray vlessenc` prints an X25519-auth pair and an ML-KEM-768-auth pair;
  // we use the X25519-auth pair (short links/QR; the per-connection
  // ephemeral exchange is ML-KEM-768 + X25519 either way).
  const vlessEncDecryptionRe = /^mlkem768x25519plus\.(native|xorpub|random)\.(\d+)s\.([A-Za-z0-9_-]{40,})$/;
  const vlessEncEncryptionRe = /^mlkem768x25519plus\.(native|xorpub|random)\.(0rtt|1rtt)\.([A-Za-z0-9_-]{40,})$/;
  function validVlessEncPair(decryption, encryption) {
    const d = vlessEncDecryptionRe.exec(String(decryption || ''));
    const e = vlessEncEncryptionRe.exec(String(encryption || ''));
    return !!(d && e && d[1] === e[1]);
  }
  function parseVlessEncOutput(text) {
    const decryptions = [...String(text || '').matchAll(/"decryption":\s*"([^"]+)"/g)].map(m => m[1]);
    const encryptions = [...String(text || '').matchAll(/"encryption":\s*"([^"]+)"/g)].map(m => m[1]);
    for (let i = 0; i < Math.min(decryptions.length, encryptions.length); i++) {
      if (validVlessEncPair(decryptions[i], encryptions[i])) return { decryption: decryptions[i], encryption: encryptions[i] };
    }
    return null;
  }
  function generateVlessEncPair() {
    // Same shape as `xray vlessenc` X25519-auth output, for hosts where the
    // Xray binary is not downloaded yet / too old to have vlessenc.
    const kp = crypto.generateKeyPairSync('x25519');
    const priv = kp.privateKey.export({ type: 'pkcs8', format: 'der' }).subarray(-32).toString('base64url');
    const pub = kp.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64url');
    return {
      decryption: 'mlkem768x25519plus.native.600s.' + priv,
      encryption: 'mlkem768x25519plus.native.0rtt.' + pub
    };
  }
  // Local Xray process that terminates VLESS Encryption. The gateway cannot
  // sniff an encrypted stream (no plaintext UUID), so unidentified streams
  // are relayed here; this inbound decrypts, then routing sends each user
  // back into the gateway as plain VLESS with that user's UUID, so the
  // existing per-user quota/metering/permitted checks and the sing-box
  // egress route all still apply. sing-box itself has no VLESS Encryption
  // support, which is why this leg runs on Xray.
  class VlessDecryptor {
    constructor(config, gateway, stateManager) {
      this.config = config; this.gateway = gateway; this.stateManager = stateManager;
      this.process = null; this.port = 0; this.signature = ''; this.stopped = false;
      this.building = false; this.rebuildAgain = false;
    }
    accounts() {
      const state = this.stateManager.state;
      const list = [{ id: 'shared', uuid: state.uuid }];
      const manager = this.config.userManager;
      if (manager && !manager.loadError) {
        for (const u of manager.users) {
          if (!u.archivedAt && u.protocols.includes('vless')) list.push({ id: u.id, uuid: u.uuid });
        }
      }
      return list.filter(a => a.uuid);
    }
    buildConfig(port, reentryPort) {
      const accounts = this.accounts();
      return {
        log: { loglevel: 'warning' },
        inbounds: [{
          tag: 'vless-encryption-in', listen: '127.0.0.1', port, protocol: 'vless',
          settings: {
            clients: accounts.map(a => ({ id: a.uuid, email: a.id, level: 0 })),
            decryption: this.stateManager.state.vlessDecryption
          },
          streamSettings: { network: 'tcp', security: 'none' }
        }],
        outbounds: [
          ...accounts.map(a => ({
            tag: 'to-gateway-' + a.id, protocol: 'vless',
            settings: { vnext: [{ address: '127.0.0.1', port: reentryPort, users: [{ id: a.uuid, encryption: 'none', level: 0 }] }] },
            streamSettings: { network: 'tcp', security: 'none' }
          })),
          { tag: 'block', protocol: 'blackhole' }
        ],
        routing: {
          domainStrategy: 'AsIs',
          rules: accounts.map(a => ({ type: 'field', user: [a.id], outboundTag: 'to-gateway-' + a.id }))
        }
      };
    }
    currentSignature(reentryPort) {
      return JSON.stringify([this.stateManager.state.vlessDecryption, reentryPort, this.accounts()]);
    }
    async start() {
      if (this.stopped || this.building) { this.rebuildAgain = true; return !!this.process; }
      this.building = true;
      try {
        const reentryPort = await this.gateway.ensureReentryPort();
        const signature = this.currentSignature(reentryPort);
        if (this.process && signature === this.signature) return true;
        const port = await freePort(); // new port each rebuild; old process retires after a grace period so live connections survive user changes
        const cfg = this.buildConfig(port, reentryPort);
        this.file = path.join(this.config.paths.dataDir, 'vless-decryptor.json');
        fs.writeFileSync(this.file, JSON.stringify(cfg), { mode: 0o600 });
        try { fs.chmodSync(this.file, 0o600); } catch {}
        await new Promise((resolve, reject) => execFile(this.config.paths.xrayBin, ['run', '-test', '-c', this.file], { windowsHide: true, timeout: 15000, maxBuffer: 262144 }, error => error ? reject(error) : resolve()));
        const old = this.process;
        const child = spawn(this.config.paths.xrayBin, ['run', '-c', this.file], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
        child.stderr.on('data', () => {});
        let failed = false;
        child.once('error', () => { failed = true; });
        child.once('exit', () => {
          failed = true;
          if (this.process === child) {
            this.process = null; this.signature = '';
            this.config.vlessEncryptionActive = false;
            if (this.gateway.ports) this.gateway.ports.vlessDecryptor = 0;
            if (!this.stopped && this.config.vlessEncryption !== false) {
              Logger.warn('VLESS Encryption engine stopped; plain links are served until it restarts.');
              clearTimeout(this.retry); this.retry = setTimeout(() => this.start(), 5000); this.retry.unref();
            }
          }
        });
        const deadline = Date.now() + 10000;
        let ready = false;
        while (!ready && !failed && Date.now() < deadline) {
          ready = await new Promise(resolve => { const s = net.connect(port, '127.0.0.1'); const done = v => { s.destroy(); resolve(v); }; s.setTimeout(300, () => done(false)); s.once('connect', () => done(true)); s.once('error', () => done(false)); });
          if (!ready) await new Promise(r => setTimeout(r, 50));
        }
        if (!ready) { try { child.kill(); } catch {} throw new Error('VLESS Encryption listener did not become ready'); }
        this.process = child; this.port = port; this.signature = signature;
        if (this.gateway.ports) this.gateway.ports.vlessDecryptor = port;
        this.config.vlessEncryptionActive = true;
        if (old && old !== child) {
          // Stale accounts in the old process cannot pass the gateway
          // re-entry checks, so it is safe to let live connections finish.
          this.retired = this.retired || new Set(); this.retired.add(old);
          const timer = setTimeout(() => { this.retired.delete(old); try { old.kill(); } catch {} }, 10 * 60000);
          timer.unref();
        }
        Logger.success('VLESS Encryption (mlkem768x25519plus) ready for plain VLESS configs.');
        return true;
      } catch (error) {
        this.config.vlessEncryptionActive = false;
        if (this.gateway.ports) this.gateway.ports.vlessDecryptor = 0;
        Logger.warn('VLESS Encryption unavailable (' + String(error.message || error).split('\n')[0] + '); serving plain VLESS links. Check the Xray-core version (needs >= 25.9.5).');
        return false;
      } finally {
        this.building = false;
        if (this.rebuildAgain && !this.stopped) { this.rebuildAgain = false; setImmediate(() => this.start()); }
      }
    }
    schedule() {
      if (this.stopped) return;
      clearTimeout(this.scheduleTimer);
      this.scheduleTimer = setTimeout(() => this.start(), 300);
      this.scheduleTimer.unref();
    }
    stop() {
      this.stopped = true;
      clearTimeout(this.retry); clearTimeout(this.scheduleTimer);
      if (this.process) { try { this.process.kill(); } catch {} this.process = null; }
      for (const old of this.retired || []) { try { old.kill(); } catch {} }
      this.retired = new Set();
      this.signature = ''; this.config.vlessEncryptionActive = false;
      if (this.gateway.ports) this.gateway.ports.vlessDecryptor = 0;
    }
  }
  return {nodes,forClient,tlsFrontend,Bridge,variants,VlessDecryptor,validVlessEncPair,parseVlessEncOutput,generateVlessEncPair};
}
module.exports = createTransportSupport;
