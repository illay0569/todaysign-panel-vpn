'use strict';
/* Today Sign Panel SPA (vanilla JS, no dependencies, no CDN). */
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => [...(el || document).querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function fmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  const u = ['KB', 'MB', 'GB', 'TB', 'PB']; let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return n.toFixed(n >= 100 ? 0 : n >= 10 ? 1 : 2) + ' ' + u[i];
}
function fmtDate(ms) { return ms ? new Date(ms).toISOString().slice(0, 10) : '—'; }
function daysLeft(ms) { return ms ? Math.max(0, Math.ceil((ms - Date.now()) / 86400000)) + 'd left' : 'no expiry'; }
function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 3200);
}
async function api(path, opts = {}) {
  const res = await fetch('api/' + path, {
    method: opts.method || 'GET',
    headers: { 'content-type': 'application/json', 'x-panel-request': '1', ...(opts.headers || {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied ✓'); }
  catch { prompt('Copy this:', text); }
}
let ME = null;
const app = $('#app');

function modal(html, wide) {
  closeModal();
  const back = document.createElement('div');
  back.className = 'modal-back'; back.id = 'modal-back';
  back.innerHTML = `<div class="modal${wide ? ' wide' : ''}">${html}</div>`;
  back.addEventListener('click', (e) => { if (e.target === back) closeModal(); });
  document.body.appendChild(back);
  return $('.modal', back);
}
function closeModal() { const m = $('#modal-back'); if (m) m.remove(); }

function shell(active, content) {
  const links = [['dashboard', 'Dashboard'], ['inbounds', 'Inbounds'], ['clients', 'Clients'],
    ['advanced', 'Xray / Advanced'], ['settings', 'Settings']];
  app.innerHTML = `
  <header class="topbar"><div class="topbar-in">
    <div class="brand"><div class="globe"></div><div>Today Sign<small>Panel</small></div></div>
    <nav class="main">${links.map(([k, label]) => `<a href="#/${k}" class="${active === k ? 'active' : ''}">${label}</a>`).join('')}</nav>
    <button class="btn ghost small" id="theme-btn" title="Toggle dark theme">◐</button>
    <span class="muted small">${esc(ME ? ME.username : '')}</span>
    <button class="btn ghost small" id="logout-btn">Log out</button>
  </div></header>
  <main class="wrap">${content}</main>`;
  $('#logout-btn').onclick = async () => { await api('logout', { method: 'POST' }); ME = null; location.hash = '#/login'; render(); };
  $('#theme-btn').onclick = () => {
    const cur = document.documentElement.dataset.theme === 'dark' ? '' : 'dark';
    document.documentElement.dataset.theme = cur;
    localStorage.setItem('ts-theme', cur);
  };
}
if (localStorage.getItem('ts-theme') === 'dark') document.documentElement.dataset.theme = 'dark';

// ---------- auth pages ----------
async function pageAuth(needsSetup) {
  app.innerHTML = `<div class="auth-wrap"><div class="auth-card">
    <div class="globe"></div>
    <h1>Today Sign Panel</h1>
    <p class="muted">${needsSetup ? 'Create the first admin account to get started.' : 'Log in to manage your server.'}</p>
    <div id="auth-err"></div>
    <form id="auth-form">
      <div class="field"><label>Username</label><input name="username" autocomplete="username" required></div>
      <div class="field"><label>Password${needsSetup ? ' (at least 10 characters)' : ''}</label>
      <input name="password" type="password" autocomplete="${needsSetup ? 'new-password' : 'current-password'}" required></div>
      <div class="field" id="totp-field" hidden><label>2FA code</label><input name="totp" inputmode="numeric" autocomplete="one-time-code"></div>
      <button class="btn" type="submit">${needsSetup ? 'Create admin account' : 'Log in'}</button>
    </form>
    <p class="muted small" style="margin-top:18px">Earth texture: NASA Blue Marble (public domain)</p>
  </div></div>`;
  $('#auth-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      if (needsSetup) {
        await api('setup', { method: 'POST', body: { username: fd.get('username'), password: fd.get('password') } });
        toast('Admin created. Now log in.');
        return render();
      }
      const r = await api('login', { method: 'POST', body: { username: fd.get('username'), password: fd.get('password'), totp: fd.get('totp') || '' } });
      if (r.needTotp) { $('#totp-field').hidden = false; $('input[name=totp]').focus(); return; }
      ME = await api('me');
      location.hash = ME.mustChange ? '#/settings' : '#/dashboard';
      render();
    } catch (err) { $('#auth-err').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
}

// ---------- dashboard ----------
async function pageDashboard() {
  shell('dashboard', '<p class="muted">Loading…</p>');
  const d = await api('dashboard');
  const memPct = Math.round(100 * (1 - d.mem_free / d.mem_total));
  const diskPct = d.disk_total ? Math.round(100 * (1 - d.disk_free / d.disk_total)) : 0;
  const up = (s) => { const days = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return (days ? days + 'd ' : '') + h + 'h ' + m + 'm'; };
  shell('dashboard', `
    <div class="row between"><h1>Dashboard</h1>
      <div class="row">
        <button class="btn ghost small" data-xray="start">Start Xray</button>
        <button class="btn ghost small" data-xray="stop">Stop</button>
        <button class="btn small" data-xray="restart">Restart Xray</button>
      </div></div>
    <p class="muted">Panel + subscription share port <strong>${d.panel_port}</strong>${d.base_path ? ' · panel path <code>' + esc(d.base_path) + '</code>' : ''}${d.sub_port && d.sub_port !== d.panel_port ? ' · separate sub port ' + d.sub_port : ''} · ${esc(d.hostname)}</p>
    <div class="stats">
      <div class="stat"><div class="k">CPU</div><div class="v">${d.cpu_percent}%</div><div class="s">${d.cpu_cores} cores · load ${d.load.map((x) => x.toFixed(2)).join(' / ')}</div></div>
      <div class="stat"><div class="k">Memory</div><div class="v">${memPct}%</div><div class="s">${fmtBytes(d.mem_total - d.mem_free)} / ${fmtBytes(d.mem_total)}</div></div>
      <div class="stat"><div class="k">Disk</div><div class="v">${diskPct}%</div><div class="s">${fmtBytes(d.disk_free)} free of ${fmtBytes(d.disk_total)}</div></div>
      <div class="stat"><div class="k">Uptime</div><div class="v">${up(d.uptime_sec)}</div><div class="s">panel ${up(d.panel_uptime_sec)}</div></div>
      <div class="stat"><div class="k">Xray</div><div class="v">${d.xray.running ? 'Running' : (d.xray.binExists ? 'Stopped' : 'Not installed')}</div>
        <div class="s">${esc(d.xray.version || d.xray.bin)}${d.xray.lastError ? '<br>' + esc(d.xray.lastError) : ''}</div></div>
      <div class="stat"><div class="k">Users online</div><div class="v">${d.clients_online} <span class="muted" style="font-size:16px">/ ${d.clients_total}</span></div>
        <div class="s">${d.inbounds_enabled}/${d.inbounds_total} inbounds enabled</div></div>
      <div class="stat"><div class="k">Total traffic</div><div class="v">${fmtBytes(d.traffic_up + d.traffic_down)}</div>
        <div class="s">↑ ${fmtBytes(d.traffic_up)} · ↓ ${fmtBytes(d.traffic_down)}</div></div>
    </div>
    <section class="card"><h2>Traffic — last 14 days</h2><canvas id="chart" width="1040" height="240" style="width:100%;height:auto"></canvas>
    <p class="muted small">Daily upload + download from hourly snapshots. Per-inbound and per-client totals are on the Inbounds / Clients pages.</p></section>
    <section class="card"><h2>Online users</h2><div id="online"><p class="muted">Loading…</p></div></section>`);
  $$('[data-xray]').forEach((b) => b.onclick = async () => {
    try { const r = await api('xray/' + b.dataset.xray, { method: 'POST' }); toast(r.message || 'Done'); pageDashboard(); }
    catch (e) { toast(e.message); }
  });
  drawChart(d.snapshots);
  const online = await api('online');
  $('#online').innerHTML = online.length ? `<div class="table-wrap"><table><tr><th>User</th><th>Inbound</th><th>IPs (10 min)</th><th>Traffic</th><th>Last seen</th></tr>
    ${online.map((c) => `<tr><td><span class="dot on"></span>${esc(c.email)}</td><td>${esc(c.inbound_remark)} (${esc(c.protocol)})</td>
      <td>${c.ips.map((i) => esc(i.ip)).join(', ') || '—'}</td><td>${fmtBytes(c.up + c.down)}</td>
      <td>${new Date(c.last_online_at).toLocaleTimeString()}</td></tr>`).join('')}</table></div>`
    : '<p class="muted">No users online in the last 5 minutes. (Online status comes from Xray traffic counters + access log.)</p>';
}
function drawChart(snapshots) {
  const cv = $('#chart'); if (!cv) return;
  const ctx = cv.getContext('2d');
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    const start = dayStart.getTime() - i * 86400000, end = start + 86400000;
    const inDay = snapshots.filter((s) => s.ts >= start && s.ts < end);
    const before = snapshots.filter((s) => s.ts < start).pop();
    let used = 0;
    if (inDay.length) {
      const last = inDay[inDay.length - 1];
      const base = before || inDay[0];
      used = Math.max(0, (last.total_up + last.total_down) - (base.total_up + base.total_down));
    }
    days.push({ label: new Date(start).toISOString().slice(5, 10), used });
  }
  const max = Math.max(...days.map((d) => d.used), 1);
  const W = cv.width, H = cv.height, pad = 34, bw = (W - pad * 2) / days.length;
  const dark = document.documentElement.dataset.theme === 'dark';
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = dark ? '#A79E8C' : '#6F6A5E'; ctx.font = '12px sans-serif';
  ctx.fillText(fmtBytes(max), 2, 16);
  days.forEach((d, i) => {
    const h = Math.max(2, (H - 56) * d.used / max);
    ctx.fillStyle = dark ? '#F5F2EC' : '#111111';
    const x = pad + i * bw + 4;
    ctx.beginPath(); ctx.roundRect(x, H - 30 - h, bw - 8, h, 4); ctx.fill();
    ctx.fillStyle = dark ? '#A79E8C' : '#6F6A5E';
    ctx.fillText(d.label, x, H - 12);
    if (d.used) ctx.fillText(fmtBytes(d.used), x, H - 38 - h);
  });
}

// ---------- inbounds ----------
const PROTOCOLS = ['vless', 'vmess', 'trojan', 'shadowsocks', 'wireguard', 'http', 'socks', 'dokodemo-door'];
const TRANSPORTS = ['tcp', 'ws', 'grpc', 'httpupgrade', 'xhttp', 'kcp'];
async function pageInbounds() {
  shell('inbounds', '<p class="muted">Loading…</p>');
  const rows = await api('inbounds');
  shell('inbounds', `
    <div class="row between"><h1>Inbounds</h1><button class="btn" id="add-inbound">+ Add inbound</button></div>
    <p class="muted">One main inbound on 443 with fallbacks can share its port with the panel, subscription and other protocols — see Settings → Single-port mode and the README.</p>
    <div class="toolbar"><input class="grow" id="inbound-search" placeholder="Search inbounds…"></div>
    <section class="card"><div class="table-wrap"><table>
      <tr><th></th><th>Remark</th><th>Protocol</th><th>Port</th><th>Transport / Security</th><th>Clients</th><th>Traffic</th><th>Actions</th></tr>
      ${rows.map((i) => `<tr data-search="${esc((i.remark + ' ' + i.protocol + ' ' + i.port).toLowerCase())}">
        <td><span class="dot ${i.enabled ? 'on' : ''}"></span></td>
        <td><strong>${esc(i.remark)}</strong>${i.expiry_ms ? `<div class="muted small">expires ${fmtDate(i.expiry_ms)}</div>` : ''}</td>
        <td>${esc(i.protocol)}</td><td>${i.port}</td>
        <td>${esc(i.transport)}${i.security !== 'none' ? ' / ' + esc(i.security) : ''}</td>
        <td>${i.online_clients} online / ${i.client_count}</td>
        <td>↑ ${fmtBytes(i.up)} ↓ ${fmtBytes(i.down)}${i.total_gb ? `<div class="muted small">limit ${i.total_gb} GB</div>` : ''}</td>
        <td><div class="row">
          <a class="btn ghost small" href="#/clients?inbound=${i.id}">Clients</a>
          <button class="btn ghost small" data-edit="${i.id}">Edit</button>
          <button class="btn ghost small" data-toggle="${i.id}">${i.enabled ? 'Disable' : 'Enable'}</button>
          <button class="btn ghost small" data-clone="${i.id}">Clone</button>
          <button class="btn ghost small" data-reset="${i.id}">Reset traffic</button>
          <button class="btn danger small" data-del="${i.id}">Delete</button>
        </div></td></tr>`).join('') || '<tr><td colspan="8" class="muted">No inbounds yet. Add your first one.</td></tr>'}
    </table></div></section>`);
  $('#add-inbound').onclick = () => inboundForm(null);
  $('#inbound-search').oninput = (e) => {
    const q = e.target.value.toLowerCase();
    $$('tr[data-search]').forEach((tr) => tr.style.display = tr.dataset.search.includes(q) ? '' : 'none');
  };
  $$('[data-edit]').forEach((b) => b.onclick = () => inboundForm(rows.find((r) => r.id == b.dataset.edit)));
  $$('[data-toggle]').forEach((b) => b.onclick = async () => { await api(`inbounds/${b.dataset.toggle}/toggle`, { method: 'POST' }); pageInbounds(); });
  $$('[data-clone]').forEach((b) => b.onclick = async () => {
    const port = prompt('Port for the cloned inbound:', '');
    if (!port) return;
    try { await api(`inbounds/${b.dataset.clone}/clone`, { method: 'POST', body: { port: +port, withClients: confirm('Also copy its clients?') } }); pageInbounds(); }
    catch (e) { toast(e.message); }
  });
  $$('[data-reset]').forEach((b) => b.onclick = async () => {
    if (!confirm('Reset traffic for this inbound and all its clients?')) return;
    await api(`inbounds/${b.dataset.reset}/reset-traffic`, { method: 'POST' }); pageInbounds();
  });
  $$('[data-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('Delete this inbound and all its clients?')) return;
    await api(`inbounds/${b.dataset.del}`, { method: 'DELETE' }); pageInbounds();
  });
}
function inboundForm(i) {
  const v = i || { remark: '', protocol: 'vless', port: 443, listen: '', transport: 'tcp', security: 'reality',
    sni: '', alpn: '', fingerprint: 'chrome', path: '/', host: '', service_name: '', xhttp_mode: 'auto',
    reality_dest: 'www.microsoft.com:443', reality_server_names: 'www.microsoft.com', reality_private_key: '',
    reality_public_key: '', reality_short_ids: '', cert_file: '', key_file: '', ss_method: 'aes-256-gcm',
    wg_mtu: 1420, tunnel_address: '', tunnel_port: 0, fallbacks: '[]', external_address: '', external_port: 0,
    sniffing: 1, total_gb: 0, expiry_ms: 0, enabled: 1, allow_insecure: 0 };
  const sel = (name, options, cur) => `<select name="${name}">${options.map((o) => `<option ${o === cur ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
  const m = modal(`<h2>${i ? 'Edit' : 'Add'} inbound</h2><div id="form-err"></div>
  <form id="inbound-form">
    <div class="grid2">
      <div class="field"><label>Remark</label><input name="remark" value="${esc(v.remark)}" placeholder="e.g. Germany Reality"></div>
      <div class="field"><label>Protocol</label>${sel('protocol', PROTOCOLS, v.protocol)}</div>
      <div class="field"><label>Port</label><div class="row"><input name="port" type="number" value="${v.port}" required style="flex:1">
        <button type="button" class="btn ghost small" id="rand-port">Random</button></div></div>
      <div class="field"><label>Listen (empty = all)</label><input name="listen" value="${esc(v.listen)}" placeholder="0.0.0.0"></div>
      <div class="field"><label>Transport</label>${sel('transport', TRANSPORTS, v.transport)}</div>
      <div class="field"><label>Security</label>${sel('security', ['none', 'tls', 'reality'], v.security)}</div>
    </div>
    <div class="grid2">
      <div class="field"><label>SNI</label><input name="sni" value="${esc(v.sni)}" placeholder="example.com"></div>
      <div class="field"><label>ALPN (comma separated)</label><input name="alpn" value="${esc(v.alpn)}" placeholder="h2,http/1.1"></div>
      <div class="field"><label>Path (ws / httpupgrade / xhttp)</label><input name="path" value="${esc(v.path)}"></div>
      <div class="field"><label>Host header</label><input name="host" value="${esc(v.host)}"></div>
      <div class="field"><label>gRPC service name</label><input name="service_name" value="${esc(v.service_name)}"></div>
      <div class="field"><label>XHTTP mode</label>${sel('xhttp_mode', ['auto', 'packet-up', 'stream-up', 'stream-one'], v.xhttp_mode)}</div>
      <div class="field"><label>Fingerprint (uTLS)</label>${sel('fingerprint', ['chrome', 'firefox', 'safari', 'ios', 'android', 'edge', 'random'], v.fingerprint)}</div>
      <div class="field"><label>Shadowsocks method</label>${sel('ss_method', ['aes-256-gcm', 'aes-128-gcm', 'chacha20-poly1305', '2022-blake3-aes-256-gcm', '2022-blake3-aes-128-gcm'], v.ss_method)}</div>
    </div>
    <h3>REALITY</h3>
    <div class="grid2">
      <div class="field"><label>Dest (target site)</label><input name="reality_dest" value="${esc(v.reality_dest)}"></div>
      <div class="field"><label>Server names (comma separated)</label><input name="reality_server_names" value="${esc(v.reality_server_names)}"></div>
      <div class="field"><label>Private key</label><input name="reality_private_key" value="${esc(v.reality_private_key)}" placeholder="empty = auto-generate"></div>
      <div class="field"><label>Public key</label><input name="reality_public_key" value="${esc(v.reality_public_key)}"></div>
      <div class="field"><label>Short IDs (comma separated)</label><input name="reality_short_ids" value="${esc(v.reality_short_ids)}"></div>
      <div class="field"><label>&nbsp;</label><button type="button" class="btn ghost" id="gen-reality">Generate keypair</button></div>
    </div>
    <h3>TLS certificate (for security=tls)</h3>
    <div class="grid2">
      <div class="field"><label>Certificate file path</label><input name="cert_file" value="${esc(v.cert_file)}" placeholder="/etc/letsencrypt/live/domain/fullchain.pem"></div>
      <div class="field"><label>Key file path</label><input name="key_file" value="${esc(v.key_file)}" placeholder="/etc/letsencrypt/live/domain/privkey.pem"></div>
    </div>
    <h3>WireGuard / Tunnel</h3>
    <div class="grid3">
      <div class="field"><label>WireGuard MTU</label><input name="wg_mtu" type="number" value="${v.wg_mtu}"></div>
      <div class="field"><label>Tunnel dest address (dokodemo-door)</label><input name="tunnel_address" value="${esc(v.tunnel_address)}"></div>
      <div class="field"><label>Tunnel dest port</label><input name="tunnel_port" type="number" value="${v.tunnel_port}"></div>
    </div>
    <h3>Fallbacks (share one port — VLESS/Trojan + TLS/REALITY)</h3>
    <div class="field"><label>Fallbacks JSON: [{name, alpn, path, dest, xver}]</label>
      <textarea name="fallbacks" class="code" style="min-height:70px">${esc(v.fallbacks)}</textarea></div>
    ${i ? '<button type="button" class="btn ghost" id="fallback-preset">Apply single-port preset (panel + subscription via this port)</button>' : '<p class="muted small">Save the inbound first, then edit it to apply the single-port preset.</p>'}
    <h3>Limits &amp; share-link override</h3>
    <div class="grid3">
      <div class="field"><label>Inbound traffic limit GB (0 = ∞)</label><input name="total_gb" type="number" step="any" value="${v.total_gb}"></div>
      <div class="field"><label>Inbound expiry</label><input name="expiry_date" type="date" value="${v.expiry_ms ? fmtDate(v.expiry_ms) : ''}"></div>
      <div class="field"><label>External address (links)</label><input name="external_address" value="${esc(v.external_address)}" placeholder="cdn.example.com"></div>
      <div class="field"><label>External port (links, 0 = same)</label><input name="external_port" type="number" value="${v.external_port}"></div>
    </div>
    <div class="row" style="margin:8px 0 16px">
      <label class="switch"><input type="checkbox" name="enabled" ${v.enabled ? 'checked' : ''}> Enabled</label>
      <label class="switch"><input type="checkbox" name="sniffing" ${v.sniffing ? 'checked' : ''}> Sniffing</label>
      <label class="switch"><input type="checkbox" name="allow_insecure" ${v.allow_insecure ? 'checked' : ''}> allowInsecure in links</label>
    </div>
    <div class="row"><button class="btn" type="submit">Save inbound</button>
    <button class="btn ghost" type="button" onclick="document.querySelector('#modal-back').remove()">Cancel</button></div>
  </form>`, true);
  $('#rand-port', m).onclick = async () => { const r = await api('random'); $('input[name=port]', m).value = r.port; };
  $('#gen-reality', m).onclick = async () => {
    const kp = await api('reality/keypair', { method: 'POST' });
    $('input[name=reality_private_key]', m).value = kp.privateKey;
    $('input[name=reality_public_key]', m).value = kp.publicKey;
    if (!$('input[name=reality_short_ids]', m).value) $('input[name=reality_short_ids]', m).value = kp.shortId;
  };
  const preset = $('#fallback-preset', m);
  if (preset) preset.onclick = async () => {
    try {
      const r = await api(`inbounds/${i.id}/fallback-preset`, { method: 'POST', body: {} });
      $('textarea[name=fallbacks]', m).value = JSON.stringify(r.fallbacks, null, 2);
      toast('Single-port fallbacks applied' + (r.note ? ' — ' + r.note : ''));
    } catch (e) { toast(e.message); }
  };
  $('#inbound-form', m).onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = Object.fromEntries(fd.entries());
    body.enabled = fd.get('enabled') ? 1 : 0;
    body.sniffing = fd.get('sniffing') ? 1 : 0;
    body.allow_insecure = fd.get('allow_insecure') ? 1 : 0;
    body.expiry_ms = body.expiry_date ? new Date(body.expiry_date + 'T23:59:59').getTime() : 0;
    delete body.expiry_date;
    try {
      if (i) await api(`inbounds/${i.id}`, { method: 'PUT', body });
      else await api('inbounds', { method: 'POST', body });
      closeModal(); toast('Inbound saved'); pageInbounds();
    } catch (err) { $('#form-err', m).innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
}

// ---------- clients ----------
async function pageClients(params) {
  shell('clients', '<p class="muted">Loading…</p>');
  const inbounds = await api('inbounds');
  const filterInbound = params.get('inbound') || '';
  const clients = await api('clients' + (filterInbound ? '?inbound_id=' + filterInbound : ''));
  const inboundName = (id) => { const i = inbounds.find((x) => x.id == id); return i ? `${i.remark} (${i.protocol}:${i.port})` : '#' + id; };
  shell('clients', `
    <div class="row between"><h1>Clients</h1>
      <div class="row">
        <button class="btn ghost" id="bulk-create">Bulk create</button>
        <button class="btn ghost" id="delete-depleted">Delete expired / depleted</button>
        <button class="btn" id="add-client">+ Add client</button>
      </div></div>
    <div class="toolbar">
      <select id="client-inbound-filter" style="width:auto">
        <option value="">All inbounds</option>
        ${inbounds.map((i) => `<option value="${i.id}" ${String(i.id) === filterInbound ? 'selected' : ''}>${esc(i.remark)} (${esc(i.protocol)}:${i.port})</option>`).join('')}
      </select>
      <input class="grow" id="client-search" placeholder="Search email / sub ID…">
    </div>
    <div class="toolbar" id="bulk-bar" hidden>
      <strong id="bulk-count"></strong>
      <button class="btn ghost small" data-bulk="enable">Enable</button>
      <button class="btn ghost small" data-bulk="disable">Disable</button>
      <button class="btn ghost small" data-bulk="reset-traffic">Reset traffic</button>
      <button class="btn ghost small" data-bulk="extend-expiry">+30 days</button>
      <button class="btn ghost small" data-bulk="add-traffic">+10 GB</button>
      <button class="btn danger small" data-bulk="delete">Delete</button>
    </div>
    <section class="card"><div class="table-wrap"><table>
      <tr><th class="checkbox-cell"><input type="checkbox" id="check-all"></th><th>User</th><th>Inbound</th><th>Status</th><th>Traffic</th><th>Expiry</th><th>Subscription</th><th>Actions</th></tr>
      ${clients.map((c) => {
        const total = c.traffic_limit_gb > 0 ? c.traffic_limit_gb * 1024 ** 3 : 0;
        const pct = total ? Math.min(100, Math.round(100 * c.used_bytes / total)) : 0;
        return `<tr data-search="${esc((c.email + ' ' + c.sub_id).toLowerCase())}">
        <td class="checkbox-cell"><input type="checkbox" class="client-check" value="${c.id}"></td>
        <td><span class="dot ${c.online ? 'on' : ''}"></span><strong>${esc(c.email)}</strong>
          <div class="muted small">sub: ${esc(c.sub_id)}${c.ip_limit ? ' · IP limit ' + c.ip_limit : ''}${c.hwid_limit ? ' · devices ' + c.hwid_limit : ''}</div></td>
        <td>${esc(inboundName(c.inbound_id))}</td>
        <td><span class="badge ${c.state === 'active' ? 'ok' : 'bad'}">${esc(c.state)}</span>${c.online ? ' <span class="badge ok">online</span>' : ''}</td>
        <td>${fmtBytes(c.used_bytes)}${total ? ' / ' + c.traffic_limit_gb + ' GB' : ' / ∞'}
          ${total ? `<div class="bar" style="width:130px"><i style="width:${pct}%"></i></div>` : ''}
          <div class="muted small">↑ ${fmtBytes(c.up)} ↓ ${fmtBytes(c.down)}</div></td>
        <td>${fmtDate(c.expiry_ms)}<div class="muted small">${daysLeft(c.expiry_ms)}</div></td>
        <td><div class="row">
          <button class="btn ghost small" data-copy="${esc(c.sub_link)}">Copy sub</button>
          <button class="btn ghost small" data-qrsub="${c.id}">QR</button>
        </div></td>
        <td><div class="row">
          <button class="btn ghost small" data-share="${c.id}">Share / QR</button>
          <button class="btn ghost small" data-edit="${c.id}">Edit</button>
          <button class="btn ghost small" data-toggle="${c.id}">${c.enabled ? 'Disable' : 'Enable'}</button>
          <button class="btn ghost small" data-reset="${c.id}">Reset</button>
          <button class="btn danger small" data-del="${c.id}">Delete</button>
        </div></td></tr>`;
      }).join('') || '<tr><td colspan="8" class="muted">No clients yet.</td></tr>'}
    </table></div></section>`);
  $('#client-inbound-filter').onchange = (e) => { location.hash = '#/clients' + (e.target.value ? '?inbound=' + e.target.value : ''); render(); };
  $('#client-search').oninput = (e) => {
    const q = e.target.value.toLowerCase();
    $$('tr[data-search]').forEach((tr) => tr.style.display = tr.dataset.search.includes(q) ? '' : 'none');
  };
  const selected = () => $$('.client-check:checked').map((x) => +x.value);
  const updateBulk = () => {
    const n = selected().length;
    $('#bulk-bar').hidden = n === 0;
    $('#bulk-count').textContent = n + ' selected';
  };
  $$('.client-check').forEach((x) => x.onchange = updateBulk);
  $('#check-all').onchange = (e) => { $$('.client-check').forEach((x) => x.checked = e.target.checked); updateBulk(); };
  $$('[data-bulk]').forEach((b) => b.onclick = async () => {
    const action = b.dataset.bulk;
    if (action === 'delete' && !confirm('Delete selected clients?')) return;
    await api('clients/bulk', { method: 'POST', body: { ids: selected(), action, days: 30, gb: 10 } });
    toast('Done'); pageClients(params);
  });
  $('#add-client').onclick = () => clientForm(null, inbounds, filterInbound);
  $('#bulk-create').onclick = () => bulkCreateForm(inbounds, filterInbound, params);
  $('#delete-depleted').onclick = async () => {
    if (!confirm('Delete all expired and traffic-exhausted clients?')) return;
    const r = await api('clients/delete-depleted', { method: 'POST' });
    toast('Deleted ' + r.deleted + ' clients'); pageClients(params);
  };
  $$('[data-copy]').forEach((b) => b.onclick = () => copyText(b.dataset.copy));
  $$('[data-share]').forEach((b) => b.onclick = () => shareModal(clients.find((c) => c.id == b.dataset.share)));
  $$('[data-qrsub]').forEach((b) => b.onclick = () => {
    const c = clients.find((x) => x.id == b.dataset.qrsub);
    shareModal(c, true);
  });
  $$('[data-edit]').forEach((b) => b.onclick = () => clientForm(clients.find((c) => c.id == b.dataset.edit), inbounds, filterInbound));
  $$('[data-toggle]').forEach((b) => b.onclick = async () => { await api(`clients/${b.dataset.toggle}/toggle`, { method: 'POST' }); pageClients(params); });
  $$('[data-reset]').forEach((b) => b.onclick = async () => { await api(`clients/${b.dataset.reset}/reset-traffic`, { method: 'POST' }); toast('Traffic reset'); pageClients(params); });
  $$('[data-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('Delete this client?')) return;
    await api(`clients/${b.dataset.del}`, { method: 'DELETE' }); pageClients(params);
  });
}
function shareModal(c, subFirst) {
  const m = modal(`<h2>${esc(c.email)}</h2>
    <p class="muted">Share this subscription link — the user opens it in a browser to see remaining traffic, expiry and QR codes; apps importing it get the config list automatically.</p>
    <label>Subscription link</label>
    <div class="linkbox"><code>${esc(c.sub_link)}</code></div>
    <div class="row"><button class="btn" id="copy-sub">Copy subscription link</button>
    <button class="btn ghost" id="qr-sub">QR</button></div>
    <div class="qrwrap" id="qr-sub-wrap" ${subFirst ? '' : 'hidden'}><canvas></canvas></div>
    <h3>Direct config link</h3>
    <div class="linkbox"><code>${esc(c.link || '(none for this protocol)')}</code></div>
    <div class="row"><button class="btn ghost" id="copy-link">Copy config link</button>
    <button class="btn ghost" id="qr-link">QR</button></div>
    <div class="qrwrap" id="qr-link-wrap" hidden><canvas></canvas></div>`);
  $('#copy-sub', m).onclick = () => copyText(c.sub_link);
  $('#copy-link', m).onclick = () => copyText(c.link);
  const draw = (wrapSel, text) => {
    const wrap = $(wrapSel, m); wrap.hidden = !wrap.hidden;
    if (!wrap.hidden && text) window.TodaySignQR.drawQr($('canvas', wrap), text);
  };
  $('#qr-sub', m).onclick = () => draw('#qr-sub-wrap', c.sub_link);
  $('#qr-link', m).onclick = () => draw('#qr-link-wrap', c.link);
  if (subFirst) window.TodaySignQR.drawQr($('#qr-sub-wrap canvas', m), c.sub_link);
}
function clientForm(c, inbounds, filterInbound) {
  const v = c || { email: '', inbound_id: filterInbound || (inbounds[0] && inbounds[0].id), uuid: '', password: '',
    flow: '', sub_id: '', traffic_limit_gb: 0, expiry_ms: 0, ip_limit: 0, hwid_limit: 0,
    reset_period_days: 0, renew_days: 0, enabled: 1 };
  const m = modal(`<h2>${c ? 'Edit' : 'Add'} client</h2><div id="form-err"></div>
  <form id="client-form">
    <div class="grid2">
      <div class="field"><label>Email / name (unique per inbound)</label><input name="email" value="${esc(v.email)}" required></div>
      <div class="field"><label>Inbound</label><select name="inbound_id">
        ${inbounds.map((i) => `<option value="${i.id}" ${String(i.id) === String(v.inbound_id) ? 'selected' : ''}>${esc(i.remark)} (${esc(i.protocol)}:${i.port})</option>`).join('')}
      </select></div>
      <div class="field"><label>UUID (VLESS/VMess, empty = auto)</label><div class="row"><input name="uuid" value="${esc(v.uuid)}" style="flex:1">
        <button type="button" class="btn ghost small" id="gen-uuid">Generate</button></div></div>
      <div class="field"><label>Password (Trojan/SS/SOCKS/HTTP, empty = auto)</label><input name="password" value="${esc(v.password)}"></div>
      <div class="field"><label>Flow</label><select name="flow">
        <option value="" ${!v.flow ? 'selected' : ''}>(none)</option>
        <option value="xtls-rprx-vision" ${v.flow === 'xtls-rprx-vision' ? 'selected' : ''}>xtls-rprx-vision</option>
      </select></div>
      <div class="field"><label>Subscription ID (same ID = one subscription)</label><div class="row"><input name="sub_id" value="${esc(v.sub_id)}" placeholder="empty = auto" style="flex:1">
        <button type="button" class="btn ghost small" id="gen-sub">Generate</button></div></div>
      <div class="field"><label>Traffic limit GB (0 = ∞)</label><input name="traffic_limit_gb" type="number" step="any" value="${v.traffic_limit_gb}"></div>
      <div class="field"><label>Expiry date</label><input name="expiry_date" type="date" value="${v.expiry_ms ? fmtDate(v.expiry_ms) : ''}"></div>
      <div class="field"><label>IP limit (0 = ∞)</label><input name="ip_limit" type="number" value="${v.ip_limit}"></div>
      <div class="field"><label>Device (HWID) limit (0 = ∞)</label><input name="hwid_limit" type="number" value="${v.hwid_limit}"></div>
      <div class="field"><label>Traffic reset every N days (0 = off)</label><input name="reset_period_days" type="number" value="${v.reset_period_days}"></div>
      <div class="field"><label>Auto-renew N days on expiry (0 = off)</label><input name="renew_days" type="number" value="${v.renew_days}"></div>
    </div>
    <label class="switch" style="margin-bottom:16px"><input type="checkbox" name="enabled" ${v.enabled ? 'checked' : ''}> Enabled</label>
    <div class="row"><button class="btn" type="submit">Save client</button>
    <button class="btn ghost" type="button" onclick="document.querySelector('#modal-back').remove()">Cancel</button></div>
  </form>`, true);
  $('#gen-uuid', m).onclick = async () => { $('input[name=uuid]', m).value = (await api('random')).uuid; };
  $('#gen-sub', m).onclick = async () => { $('input[name=sub_id]', m).value = (await api('random')).subId; };
  $('#client-form', m).onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = Object.fromEntries(fd.entries());
    body.enabled = fd.get('enabled') ? 1 : 0;
    body.expiry_ms = body.expiry_date ? new Date(body.expiry_date + 'T23:59:59').getTime() : 0;
    delete body.expiry_date;
    try {
      if (c) await api(`clients/${c.id}`, { method: 'PUT', body });
      else await api('clients', { method: 'POST', body });
      closeModal(); toast('Client saved'); render();
    } catch (err) { $('#form-err', m).innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
}
function bulkCreateForm(inbounds, filterInbound, params) {
  const m = modal(`<h2>Bulk create clients</h2><div id="form-err"></div>
  <form id="bulk-form"><div class="grid2">
    <div class="field"><label>Inbound</label><select name="inbound_id">
      ${inbounds.map((i) => `<option value="${i.id}" ${String(i.id) === String(filterInbound) ? 'selected' : ''}>${esc(i.remark)} (${esc(i.protocol)}:${i.port})</option>`).join('')}
    </select></div>
    <div class="field"><label>Count (max 200)</label><input name="count" type="number" value="10"></div>
    <div class="field"><label>Email prefix</label><input name="prefix" value="user"></div>
    <div class="field"><label>Start number</label><input name="start" type="number" value="1"></div>
    <div class="field"><label>Traffic limit GB each (0 = ∞)</label><input name="traffic_limit_gb" type="number" step="any" value="0"></div>
    <div class="field"><label>Expiry date</label><input name="expiry_date" type="date"></div>
  </div>
  <label class="switch" style="margin-bottom:16px"><input type="checkbox" name="shared_sub_id"> One shared subscription for all</label>
  <div class="row"><button class="btn" type="submit">Create</button>
  <button class="btn ghost" type="button" onclick="document.querySelector('#modal-back').remove()">Cancel</button></div></form>`);
  $('#bulk-form', m).onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = Object.fromEntries(fd.entries());
    body.shared_sub_id = fd.get('shared_sub_id') ? 1 : 0;
    body.expiry_ms = body.expiry_date ? new Date(body.expiry_date + 'T23:59:59').getTime() : 0;
    delete body.expiry_date;
    try {
      const r = await api('clients/bulk-create', { method: 'POST', body });
      closeModal(); toast(`Created ${r.created} clients` + (r.skipped.length ? `, skipped ${r.skipped.length} existing` : ''));
      pageClients(params);
    } catch (err) { $('#form-err', m).innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
}

// ---------- advanced (xray template / outbounds / routing / logs) ----------
async function pageAdvanced() {
  shell('advanced', '<p class="muted">Loading…</p>');
  const [s, status] = await Promise.all([api('settings'), api('xray/status')]);
  shell('advanced', `
    <h1>Xray / Advanced</h1>
    <section class="card"><h2>Xray core</h2>
      <p><span class="dot ${status.running ? 'on' : ''}"></span><strong>${status.running ? 'Running' : 'Stopped'}</strong>
      · ${esc(status.version || 'binary not found')} · <code>${esc(status.bin)}</code>
      ${status.lastError ? `<div class="error">${esc(status.lastError)}</div>` : ''}</p>
      <div class="row">
        <button class="btn ghost" data-xray="start">Start</button>
        <button class="btn ghost" data-xray="stop">Stop</button>
        <button class="btn" data-xray="restart">Restart</button>
        <button class="btn ghost" id="test-config">Test generated config</button>
        <button class="btn ghost" id="view-config">View generated config</button>
        <button class="btn ghost" id="geo-update">Update geoip/geosite</button>
      </div><div id="xray-msg"></div>
    </section>
    <section class="card"><h2>Config template</h2>
      <p class="muted">Base Xray JSON (log, dns, policy…). Generated inbounds + the API inbound are merged in automatically.
      Leave empty for the built-in default. Extra hand-written <code>inbounds</code> in the template are kept after the generated ones.</p>
      <textarea id="tpl" class="code" style="min-height:220px" placeholder="${esc(s._default_template.slice(0, 120))}…">${esc(s.xray_template)}</textarea>
      <div class="row" style="margin-top:10px"><button class="btn ghost small" id="tpl-default">Fill with default template</button></div>
      <h3>Outbounds (JSON array — overrides template)</h3>
      <p class="muted small">Add WARP / NordVPN / proxy-chain outbounds here manually, e.g. a WireGuard outbound for WARP.</p>
      <textarea id="outbounds" class="code" placeholder='[{"tag":"direct","protocol":"freedom"},{"tag":"blocked","protocol":"blackhole"}]'>${esc(s.xray_outbounds)}</textarea>
      <h3>Routing (JSON object — rules + balancers)</h3>
      <textarea id="routing" class="code" placeholder='{"domainStrategy":"AsIs","rules":[...],"balancers":[...]}'>${esc(s.xray_routing)}</textarea>
      <div class="row" style="margin-top:12px"><button class="btn" id="save-advanced">Save &amp; restart Xray</button></div>
      <div id="advanced-msg"></div>
    </section>
    <section class="card"><h2>Logs</h2>
      <div class="row">
        <select id="log-type" style="width:auto"><option value="panel">Panel</option><option value="xray">Xray error</option><option value="access">Xray access</option></select>
        <button class="btn ghost" id="load-logs">Load</button>
      </div>
      <pre class="logs" id="logs" style="margin-top:12px">(choose a log and press Load)</pre>
    </section>`);
  $$('[data-xray]').forEach((b) => b.onclick = async () => {
    const r = await api('xray/' + b.dataset.xray, { method: 'POST' });
    toast(r.message || 'Done'); pageAdvanced();
  });
  $('#test-config').onclick = async () => {
    const r = await api('xray/test-config', { method: 'POST' });
    $('#xray-msg').innerHTML = `<div class="${r.ok ? 'success' : 'error'}">${r.skipped ? esc(r.output) : (r.ok ? 'Config is valid ✓' : esc(r.output))}</div>`;
  };
  $('#view-config').onclick = async () => {
    const cfg = await api('xray/config');
    modal(`<h2>Generated Xray config</h2><pre class="logs">${esc(JSON.stringify(cfg, null, 2))}</pre>`, true);
  };
  $('#geo-update').onclick = async (e) => {
    e.target.disabled = true; e.target.textContent = 'Downloading…';
    try { const r = await api('xray/geo-update', { method: 'POST' }); toast('Updated: ' + r.files.join(', ')); }
    catch (err) { toast(err.message); }
    e.target.disabled = false; e.target.textContent = 'Update geoip/geosite';
  };
  $('#tpl-default').onclick = () => { $('#tpl').value = s._default_template; };
  $('#save-advanced').onclick = async () => {
    try {
      const r = await api('settings', { method: 'PUT', body: {
        xray_template: $('#tpl').value, xray_outbounds: $('#outbounds').value, xray_routing: $('#routing').value } });
      $('#advanced-msg').innerHTML = r.configOk
        ? '<div class="success">Saved. Xray is restarting with the new config.</div>'
        : `<div class="error">${esc(r.configError)}</div>`;
    } catch (e) { $('#advanced-msg').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
  };
  $('#load-logs').onclick = async () => {
    const r = await api('logs?type=' + $('#log-type').value + '&lines=300');
    $('#logs').textContent = r.lines.join('\n') || '(empty)';
    $('#logs').scrollTop = $('#logs').scrollHeight;
  };
}

// ---------- settings ----------
async function pageSettings() {
  shell('settings', '<p class="muted">Loading…</p>');
  const s = await api('settings');
  const check = (name, label) => `<label class="switch"><input type="checkbox" name="${name}" ${s[name] === '1' ? 'checked' : ''}> ${label}</label>`;
  shell('settings', `
    <h1>Settings</h1>
    ${ME.mustChange ? '<div class="notice">You logged in with a temporary password. Change it below before doing anything else.</div>' : ''}
    <form id="settings-form">
    <section class="card"><h2>Panel</h2><div class="grid2">
      <div class="field"><label>Panel port (live: ${s._panel_port_live})</label><input name="panel_port" type="number" value="${esc(s.panel_port)}"></div>
      <div class="field"><label>Panel base path (secret path, e.g. /my-panel-x7k2)</label><input name="base_path" value="${esc(s.base_path)}" placeholder="(root)"></div>
      <div class="field"><label>Server address / domain for share links</label><input name="server_address" value="${esc(s.server_address)}" placeholder="vpn.example.com or 1.2.3.4"></div>
      <div class="field"><label>Xray binary path (empty = auto-detect)</label><input name="xray_bin" value="${esc(s.xray_bin)}" placeholder="/usr/local/bin/xray"></div>
      <div class="field"><label>Panel SSL certificate file (optional)</label><input name="panel_cert_file" value="${esc(s.panel_cert_file)}"></div>
      <div class="field"><label>Panel SSL key file (optional)</label><input name="panel_key_file" value="${esc(s.panel_key_file)}"></div>
      <div class="field"><label>Xray API port (localhost only)</label><input name="xray_api_port" type="number" value="${esc(s.xray_api_port)}"></div>
    </div>
    <div class="row">${check('xray_auto_start', 'Auto-start Xray')} ${check('ip_limit_enforce', 'Enforce IP limit (disable client when distinct IPs in 10 min exceed its limit)')}</div>
    <p class="muted small">Port / base path / SSL changes apply after a panel restart. For HTTPS without cert files here, put the panel behind Caddy (see README) — recommended.</p>
    </section>
    <section class="card"><h2>Single-port mode</h2>
      <p>Panel, subscription endpoint and the subscription info page already share <strong>one port</strong> (this panel port):
      panel at <code>${esc(s._base_path_live || '/')}</code>, subscriptions at <code>/${esc(s.sub_path)}/&lt;subId&gt;</code>.</p>
      <p class="muted">To also put proxy traffic on the same public port (e.g. only 443 open): create a VLESS or Trojan inbound on 443
      with TLS (or REALITY), set a secret panel base path above, then edit that inbound and press
      <em>“Apply single-port preset”</em>. Xray fallbacks then route <code>/${esc(s.sub_path)}/…</code> and the panel path to this panel,
      while proxy clients connect normally. Shadowsocks and WireGuard (UDP) cannot share a TCP port this way and need their own ports.
      Full explanation and limits are in the README.</p>
    </section>
    <section class="card"><h2>Subscription</h2><div class="grid2">
      <div class="field"><label>Subscription path</label><input name="sub_path" value="${esc(s.sub_path)}"></div>
      <div class="field"><label>Subscription domain (for links, optional)</label><input name="sub_domain" value="${esc(s.sub_domain)}" placeholder="sub.example.com"></div>
      <div class="field"><label>Separate subscription port (0 = same as panel)</label><input name="sub_port" type="number" value="${esc(s.sub_port)}"></div>
      <div class="field"><label>Profile title</label><input name="sub_profile_title" value="${esc(s.sub_profile_title)}"></div>
      <div class="field"><label>Update interval (hours)</label><input name="sub_update_interval_hours" type="number" value="${esc(s.sub_update_interval_hours)}"></div>
      <div class="field"><label>Remark template ({remark} {email} {protocol} {port})</label><input name="sub_remark_template" value="${esc(s.sub_remark_template)}"></div>
    </div>
    <div class="row">${check('sub_enabled', 'Subscription enabled')} ${check('sub_info_page', 'Browser info page')}
    ${check('sub_json_enabled', 'JSON format')} ${check('sub_clash_enabled', 'Clash/Mihomo format')}</div>
    <p class="muted small">Apps (Today Sign VPN, v2rayNG) fetching the subscription link get base64 configs with traffic/expiry headers.
    A person opening the same link in a browser sees the info page. Force a format with <code>?format=raw|json|clash|html</code>.</p>
    </section>
    <section class="card"><h2>Telegram / Discord notifications</h2><div class="grid2">
      <div class="field"><label>Telegram bot token (from @BotFather)</label><input name="tg_token" type="password" value="${esc(s.tg_token)}" placeholder="123456:ABC…"></div>
      <div class="field"><label>Telegram chat ID</label><input name="tg_chat_id" value="${esc(s.tg_chat_id)}"></div>
      <div class="field"><label>Discord webhook URL</label><input name="discord_webhook" type="password" value="${esc(s.discord_webhook)}"></div>
    </div>
    <div class="row">${check('tg_notify_login', 'On login')} ${check('tg_notify_expiry', 'On expiry / renewal')}
    ${check('tg_notify_traffic', 'On traffic (80% / exhausted)')} ${check('tg_notify_xray', 'On Xray crash')}</div>
    <div class="row" style="margin-top:12px"><button type="button" class="btn ghost" id="tg-test">Send Telegram test</button>
    <button type="button" class="btn ghost" id="tg-backup">Send DB backup to Telegram</button></div>
    <p class="muted small">Notifications only — this bot does not accept commands. The token is stored in the local database and never shown again.</p>
    </section>
    <div class="row"><button class="btn" type="submit">Save settings</button>
    <button class="btn ghost" type="button" id="panel-restart">Restart panel</button></div>
    <div id="settings-msg"></div>
    </form>

    <section class="card" style="margin-top:16px"><h2>Account</h2>
      <form id="username-form" class="row"><input name="username" value="${esc(ME.username)}" style="max-width:260px">
      <button class="btn ghost" type="submit">Change username</button></form>
      <form id="password-form" style="margin-top:14px"><div class="grid2">
        <div class="field"><label>Current password</label><input name="current" type="password" required></div>
        <div class="field"><label>New password (min 10 chars)</label><input name="next" type="password" required></div>
      </div><button class="btn" type="submit">Change password</button></form>
      <h3>Two-factor authentication (TOTP)</h3>
      <p class="muted">${ME.totpEnabled ? '2FA is enabled for your account.' : '2FA is off. Enable it with an authenticator app.'}</p>
      <div class="row" id="totp-area">
        ${ME.totpEnabled
          ? '<input type="password" id="totp-disable-pass" placeholder="Your password" style="max-width:260px"><button class="btn danger" id="totp-disable">Disable 2FA</button>'
          : '<button class="btn ghost" id="totp-setup">Set up 2FA</button>'}
      </div>
    </section>

    <section class="card"><h2>Backup / restore</h2>
      <div class="row">
        <a class="btn" href="api/backup" download>Download database backup</a>
        <label class="btn ghost" style="cursor:pointer">Restore from file<input type="file" id="restore-file" accept=".db" hidden></label>
      </div>
      <p class="muted small">The backup contains all inbounds, clients, settings and admin password hashes — keep it private.
      Restoring keeps a safety copy of the current database in the data directory.</p>
    </section>
    <div id="admins-area"></div>
    <div id="tokens-area"></div>`);

  $('#settings-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = Object.fromEntries(fd.entries());
    for (const name of ['xray_auto_start','ip_limit_enforce','sub_enabled','sub_info_page','sub_json_enabled','sub_clash_enabled',
      'tg_notify_login','tg_notify_expiry','tg_notify_traffic','tg_notify_xray']) {
      body[name] = fd.get(name) ? '1' : '0';
    }
    try {
      const r = await api('settings', { method: 'PUT', body });
      $('#settings-msg').innerHTML = `<div class="success">Settings saved. ${esc(r.restartRequired)}</div>`;
    } catch (err) { $('#settings-msg').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
  $('#tg-test').onclick = async () => {
    const fd = new FormData($('#settings-form'));
    try { await api('settings/telegram/test', { method: 'POST', body: { tg_token: fd.get('tg_token'), tg_chat_id: fd.get('tg_chat_id') } }); toast('Telegram test sent ✓'); }
    catch (e) { toast(e.message); }
  };
  $('#tg-backup').onclick = async () => {
    try { await api('backup/telegram', { method: 'POST' }); toast('Backup sent to Telegram ✓'); }
    catch (e) { toast(e.message); }
  };
  $('#panel-restart').onclick = async () => {
    if (!confirm('Restart the panel process? It comes back automatically only under systemd / a process manager.')) return;
    try { await api('panel/restart', { method: 'POST' }); toast('Restarting… reload in a few seconds'); }
    catch (e) { toast(e.message); }
  };
  $('#username-form').onsubmit = async (e) => {
    e.preventDefault();
    const r = await api('me/username', { method: 'POST', body: { username: new FormData(e.target).get('username') } });
    ME.username = r.username; toast('Username changed'); pageSettings();
  };
  $('#password-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api('me/password', { method: 'POST', body: { current: fd.get('current'), next: fd.get('next') } });
      ME.mustChange = false; toast('Password changed ✓'); pageSettings();
    } catch (err) { toast(err.message); }
  };
  const totpSetup = $('#totp-setup');
  if (totpSetup) totpSetup.onclick = async () => {
    const r = await api('me/totp/setup', { method: 'POST' });
    $('#totp-area').innerHTML = `<div><div class="qrwrap"><canvas id="totp-qr"></canvas></div>
      <p class="muted small">Scan with your authenticator app, or enter secret manually: <code>${esc(r.secret)}</code></p>
      <div class="row"><input id="totp-code" placeholder="6-digit code" style="max-width:180px">
      <button class="btn" id="totp-enable">Enable 2FA</button></div></div>`;
    window.TodaySignQR.drawQr($('#totp-qr'), r.otpauth);
    $('#totp-enable').onclick = async () => {
      try { await api('me/totp/enable', { method: 'POST', body: { code: $('#totp-code').value } }); ME.totpEnabled = true; toast('2FA enabled ✓'); pageSettings(); }
      catch (e) { toast(e.message); }
    };
  };
  const totpDisable = $('#totp-disable');
  if (totpDisable) totpDisable.onclick = async () => {
    try { await api('me/totp/disable', { method: 'POST', body: { password: $('#totp-disable-pass').value } }); ME.totpEnabled = false; toast('2FA disabled'); pageSettings(); }
    catch (e) { toast(e.message); }
  };
  $('#restore-file').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file || !confirm('Restore this backup? Current data will be replaced (a safety copy is kept).')) return;
    const res = await fetch('api/restore', { method: 'POST', headers: { 'x-panel-request': '1' }, body: await file.arrayBuffer() });
    const data = await res.json().catch(() => ({}));
    toast(res.ok ? data.message : (data.error || 'Restore failed'));
    if (res.ok) setTimeout(() => location.reload(), 1200);
  };
  if (ME.role === 'super') { renderAdmins(); renderTokens(); }
}
async function renderAdmins() {
  const admins = await api('admins');
  $('#admins-area').innerHTML = `<section class="card"><h2>Admins</h2>
    <div class="table-wrap"><table><tr><th>Username</th><th>Role</th><th>2FA</th><th>Created</th><th></th></tr>
    ${admins.map((a) => `<tr><td><strong>${esc(a.username)}</strong>${a.must_change ? ' <span class="badge warn">must change password</span>' : ''}</td>
      <td>${esc(a.role)}</td><td>${a.totp_enabled ? 'on' : 'off'}</td><td>${fmtDate(a.created_at)}</td>
      <td>${a.username !== ME.username ? `<button class="btn danger small" data-del-admin="${a.id}">Delete</button>` : ''}</td></tr>`).join('')}
    </table></div>
    <form id="add-admin" style="margin-top:14px"><div class="grid3">
      <div class="field"><label>New admin username</label><input name="username" required></div>
      <div class="field"><label>Password (min 10)</label><input name="password" type="password" required></div>
      <div class="field"><label>Role</label><select name="role"><option value="admin">admin</option><option value="super">super</option></select></div>
    </div>
    <label class="switch" style="margin-bottom:12px"><input type="checkbox" name="must_change" checked> Force password change at first login</label>
    <div><button class="btn" type="submit">Add admin</button></div></form>
    <p class="muted small">“admin” can manage inbounds/clients/settings; only “super” can manage admins, API tokens and backup/restore.</p></section>`;
  $$('[data-del-admin]').forEach((b) => b.onclick = async () => {
    if (!confirm('Delete this admin?')) return;
    await api('admins/' + b.dataset.delAdmin, { method: 'DELETE' }); renderAdmins();
  });
  $('#add-admin').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api('admins', { method: 'POST', body: { username: fd.get('username'), password: fd.get('password'), role: fd.get('role'), must_change: fd.get('must_change') ? 1 : 0 } });
      toast('Admin added'); renderAdmins();
    } catch (err) { toast(err.message); }
  };
}
async function renderTokens() {
  const tokens = await api('api-tokens');
  $('#tokens-area').innerHTML = `<section class="card"><h2>API tokens</h2>
    <p class="muted small">Use with <code>Authorization: Bearer &lt;token&gt;</code> on the same REST API the panel uses (e.g. <code>GET /api/inbounds</code>).</p>
    <div class="table-wrap"><table><tr><th>Name</th><th>Created</th><th>Last used</th><th>Expires</th><th></th></tr>
    ${tokens.map((t) => `<tr><td>${esc(t.name)}</td><td>${fmtDate(t.created_at)}</td><td>${t.last_used_at ? fmtDate(t.last_used_at) : '—'}</td>
      <td>${t.expires_at ? fmtDate(t.expires_at) : 'never'}</td>
      <td><button class="btn danger small" data-del-token="${t.id}">Revoke</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">No tokens yet.</td></tr>'}
    </table></div>
    <form id="add-token" class="row" style="margin-top:14px">
      <input name="name" placeholder="Token name" required style="max-width:220px">
      <input name="expires_days" type="number" placeholder="Expires in days (0 = never)" style="max-width:220px">
      <button class="btn" type="submit">Create token</button></form>
    <div id="new-token"></div></section>`;
  $$('[data-del-token]').forEach((b) => b.onclick = async () => { await api('api-tokens/' + b.dataset.delToken, { method: 'DELETE' }); renderTokens(); });
  $('#add-token').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const r = await api('api-tokens', { method: 'POST', body: { name: fd.get('name'), expires_days: fd.get('expires_days') } });
    $('#new-token').innerHTML = `<div class="notice">Copy this token now — shown only once:<div class="linkbox"><code>${esc(r.token)}</code></div>
      <button class="btn ghost small" id="copy-token">Copy token</button></div>`;
    $('#copy-token').onclick = () => copyText(r.token);
  };
}

// ---------- router ----------
async function render() {
  try {
    const status = await api('status');
    if (status.needsSetup) return pageAuth(true);
    if (!ME) {
      try { ME = await api('me'); } catch { return pageAuth(false); }
    }
    const hash = location.hash || '#/dashboard';
    const [pathPart, queryPart] = hash.slice(2).split('?');
    const params = new URLSearchParams(queryPart || '');
    if (ME.mustChange && pathPart !== 'settings') { location.hash = '#/settings'; }
    switch (pathPart) {
      case 'login': return pageAuth(false);
      case 'inbounds': return pageInbounds();
      case 'clients': return pageClients(params);
      case 'advanced': return pageAdvanced();
      case 'settings': return pageSettings();
      default: return pageDashboard();
    }
  } catch (e) {
    app.innerHTML = `<div class="auth-wrap"><div class="auth-card"><div class="globe"></div>
      <h1>Today Sign Panel</h1><div class="error">${esc(e.message)}</div>
      <button class="btn" onclick="location.reload()">Retry</button></div></div>`;
  }
}
window.addEventListener('hashchange', render);
render();
