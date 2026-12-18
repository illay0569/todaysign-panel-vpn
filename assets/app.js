async function todaysignRequestJson(url, options = {}) {
  const { timeoutMs = 30000, signal, ...settings } = options;
  const method = String(settings.method || 'GET').toUpperCase(), readOnly = method === 'GET';
  const controller = new AbortController();
  let timedOut = false;
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, {once:true});
  if (signal?.aborted) cancel();
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const uncertain = readOnly ? '' : ' The result of the operation is unknown; before retrying, refresh and check the status in the panel.';
  const error = (code, message, status = 0, retryable = false) => Object.assign(new Error(message), {code, status, retryable});
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        if (controller.signal.aborted) throw new Error('aborted');
        const response = await fetch(url, {...settings, method, cache:'no-store', credentials:'same-origin', signal:controller.signal});
        if (response.status === 401) throw error('AUTH_REQUIRED', 'Admin session has ended; sign in to the panel again.', 401);
        const text = await response.text();
        let data;
        try { data = JSON.parse(text); } catch (_) {}
        const valid = data && typeof data === 'object' && !Array.isArray(data);
        if (!response.ok) {
          const message = valid && typeof data.error === 'string' ? data.error
            : response.status === 503 ? 'Server is busy; try again in a few seconds.'
            : 'Failed to receive the server response (HTTP ' + response.status + ').' + uncertain;
          throw error('HTTP_ERROR', message, response.status, [502,504].includes(response.status));
        }
        if (!valid) throw error('INVALID_RESPONSE', 'No complete valid response was received from the server.' + uncertain, response.status, true);
        return data;
      } catch (failure) {
        if (controller.signal.aborted) throw error(timedOut ? 'REQUEST_TIMEOUT' : 'REQUEST_CANCELLED',
          (timedOut ? 'Timed out waiting for the server response.' : 'Receiving the response was cancelled.') + uncertain);
        const failureInfo = ['AUTH_REQUIRED','HTTP_ERROR','INVALID_RESPONSE'].includes(failure.code) ? failure : error('NETWORK_ERROR', 'Connection to the server was lost; check your connection.' + uncertain, 0, true);
        if (!readOnly || attempt >= 1 || !failureInfo.retryable) throw failureInfo;
        await new Promise(resolve => {
          const finish = () => { clearTimeout(retryTimer); controller.signal.removeEventListener('abort', finish); resolve(); };
          const retryTimer = setTimeout(finish, 300);
          controller.signal.addEventListener('abort', finish, {once:true});
          if (controller.signal.aborted) finish();
        });
      }
    }
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', cancel);
  }
}

let panelData = null;

function showToast(text) {
  const toast = document.getElementById('todaysignToast');
  if (!toast) return;
  toast.innerText = text;
  toast.classList.add('show');
  setTimeout(() => {
    toast.classList.remove('show');
  }, 2200);
}

function copyTextToClipboard(text) {
  if (!text) return;
  const successMsg = 'copied to clipboard.';

  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(() => {
      showToast(successMsg);
    }).catch(() => {
      fallbackCopy(text, successMsg);
    });
  } else {
    fallbackCopy(text, successMsg);
  }
}

function fallbackCopy(text, msg) {
  const textArea = document.createElement('textarea');
  textArea.value = text;
  textArea.style.position = 'fixed';
  textArea.style.opacity = '0';
  document.body.appendChild(textArea);
  textArea.focus();
  textArea.select();
  try {
    document.execCommand('copy');
    showToast(msg);
  } catch (err) {
    showToast('Copy failed.');
  }
  document.body.removeChild(textArea);
}

function openQr(text, title) {
  if (!text) return;
  const modal = document.getElementById('qrModal');
  const wrapper = document.getElementById('qrcodeWrapper');
  const titleEl = document.getElementById('qrModalTitle');
  if (!modal || !wrapper) return;

  if (titleEl && title) {
    titleEl.innerText = title;
  } else if (titleEl) {
    titleEl.innerText = 'Scan code QR';
  }

  try {
    qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
    const code = qrcode(0, 'M'); code.addData(text); code.make();
    wrapper.innerHTML = code.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
  } catch (_) { showToast('This config for QR is long; use the copy button.'); return; }

  modal.classList.add('active');
}

function closeQr() {
  document.getElementById('qrModal')?.classList.remove('active');
}

document.getElementById('qrCloseBtn')?.addEventListener('click', closeQr);
document.getElementById('qrModal')?.addEventListener('click', (e) => {
  if (e.target.id === 'qrModal') closeQr();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeQr();
});

function applyTheme(theme) {
  const isCozy = (theme === 'cozy');
  const targetTheme = isCozy ? 'cozy' : 'dark';

  document.documentElement.setAttribute('data-theme', targetTheme);
  document.body.setAttribute('data-theme', targetTheme);

  if (isCozy) {
    document.body.classList.add('theme-cozy');
  } else {
    document.body.classList.remove('theme-cozy');
  }

  const toggleBtn = document.getElementById('themeToggleBtn');
  const toggleLabel = document.getElementById('themeToggleLabel');
  if (toggleBtn) {
    const nextThemeLabel = isCozy ? 'Enable dark theme' : 'Enable warm theme';
    toggleBtn.setAttribute('data-theme', targetTheme);
    toggleBtn.setAttribute('aria-pressed', isCozy ? 'true' : 'false');
    toggleBtn.setAttribute('aria-label', nextThemeLabel);
    toggleBtn.setAttribute('title', nextThemeLabel);
    toggleBtn.classList.toggle('is-cozy', isCozy);
    const icon = toggleBtn.querySelector('svg');
    if (icon) icon.innerHTML = isCozy
      ? '<path d="M20.9 13a9 9 0 0 1-9.9-9.9A9 9 0 1 0 20.9 13Z"/>'
      : '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42"/>';
  }
  if (toggleLabel) {
    toggleLabel.textContent = isCozy ? 'Warm theme' : 'Dark theme';
  }
}

function initTheme() {
  let savedTheme = 'dark';
  try { savedTheme = localStorage.getItem('todaysign-theme') || 'dark'; } catch {}
  applyTheme(savedTheme);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || (document.body.classList.contains('theme-cozy') ? 'cozy' : 'dark');
  const nextTheme = (current === 'cozy') ? 'dark' : 'cozy';
  applyTheme(nextTheme);
  try {
    localStorage.setItem('todaysign-theme', nextTheme);
  } catch {}
  showToast(nextTheme === 'cozy' ? 'Warm theme enabled.' : 'Dark theme enabled.');
}

document.getElementById('themeToggleBtn')?.addEventListener('click', toggleTheme);
initTheme();

document.addEventListener('click', (e) => {
  if (e.target.matches('.node-uri-input')) e.target.select();
  const btn = e.target.closest('button, a');
  if (!btn) return;

  const action = btn.getAttribute('data-action');
  if (!action) return;

  if (action === 'copy-input') {
    const targetId = btn.getAttribute('data-target');
    const input = document.getElementById(targetId);
    if (input) copyTextToClipboard(input.value);
  } else if (action === 'qr-input') {
    const targetId = btn.getAttribute('data-target');
    const input = document.getElementById(targetId);
    if (input) openQr(input.value, 'Code QR Subscription');
  } else if (action === 'copy-text') {
    const raw = btn.getAttribute('data-text');
    if (raw) copyTextToClipboard(decodeURIComponent(raw));
  } else if (action === 'qr-text') {
    const raw = btn.getAttribute('data-text');
    const title = btn.getAttribute('data-title') || 'Scan code QR';
    if (raw) openQr(decodeURIComponent(raw), title);
  }
});

function handleRouting() {
  let hash = window.location.hash || '#/home';
  if (hash === '#' || hash === '') hash = '#/home';
  const page = hash.replace(/^#\/?/, '').split('?')[0].toLowerCase() || 'home';

  let validPage = 'home';
  if (page === 'subs' || page === 'sub') {
    validPage = 'subs';
  } else if (page === 'nodes' || page === 'node') {
    validPage = 'nodes';
  } else if (page === 'studio') {
    validPage = 'studio';
  } else if (page === 'users') {
    validPage = 'users';
  } else if (page === 'usage' || page === 'traffic') {
    validPage = 'usage';
  }

  document.querySelectorAll('.view-page').forEach(el => {
    el.classList.remove('active');
  });

  let targetViewId = 'viewHome';
  if (validPage === 'subs') targetViewId = 'viewSubs';
  else if (validPage === 'nodes') targetViewId = 'viewNodes';
  else if (validPage === 'usage') targetViewId = 'viewUsage';
  else if (validPage === 'studio') targetViewId = 'viewStudio';
  else if (validPage === 'users') targetViewId = 'viewUsers';

  const targetView = document.getElementById(targetViewId);
  if (targetView) targetView.classList.add('active');

  document.querySelectorAll('.nav-link, .mob-link, .drawer-nav-item').forEach(el => {
    if (el.getAttribute('data-page') === validPage) {
      el.classList.add('active');
    } else {
      el.classList.remove('active');
    }
  });

  todaysignPageTitle(validPage);
  toggleDrawer(false);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

window.addEventListener('hashchange', handleRouting);

const hamburgerBtn = document.getElementById('hamburgerBtn');
const mobileDrawer = document.getElementById('mobileDrawer');

function toggleDrawer(open) {
  if (!hamburgerBtn || !mobileDrawer) return;
  const isOpen = (typeof open === 'boolean') ? open : !mobileDrawer.classList.contains('open');
  mobileDrawer.classList.toggle('open', isOpen);
  hamburgerBtn.classList.toggle('active', isOpen);
  hamburgerBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  document.getElementById('drawerScrim')?.classList.toggle('open', isOpen);
  const smallScreen = window.matchMedia('(max-width: 850px)').matches;
  mobileDrawer.inert = smallScreen && !isOpen;
  mobileDrawer.setAttribute('aria-hidden', smallScreen && !isOpen ? 'true' : 'false');
}

hamburgerBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleDrawer();
});

mobileDrawer?.querySelectorAll('a').forEach(link => {
  link.addEventListener('click', () => toggleDrawer(false));
});

document.addEventListener('click', (e) => {
  if (mobileDrawer?.classList.contains('open')) {
    if (!mobileDrawer.contains(e.target) && !hamburgerBtn?.contains(e.target)) {
      toggleDrawer(false);
    }
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && mobileDrawer?.classList.contains('open')) {
    toggleDrawer(false);
  }
});

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#1e3a8a;');
}

let todaysignNodesState = { nodes: [], location: '', limit: 48 };
function getFilteredNodes() {
  const q = (document.getElementById('nodeSearchInput')?.value || '').trim().toLowerCase();
  const proto = (document.getElementById('nodeProtoFilter')?.value || 'all').toLowerCase();
  return (todaysignNodesState.nodes || []).filter(n => {
    if (!n || !n.uri) return false;
    const lowerType = (n.type || '').toLowerCase();
    if (lowerType.includes('hy2') || lowerType.includes('hysteria')) return false;
    if (proto !== 'all' && !lowerType.includes(proto)) return false;
    if (q && !(String(n.name || '') + ' ' + lowerType + ' ' + String(n.uri || '')).toLowerCase().includes(q)) return false;
    return true;
  });
}
function renderNodes(nodes, locationStr, keepLimit = false) {
  const container = document.getElementById('nodesContainer');
  if (!container) return;
  if (nodes !== undefined) todaysignNodesState.nodes = nodes || [];
  if (locationStr !== undefined) todaysignNodesState.location = locationStr || '';
  if (!keepLimit) todaysignNodesState.limit = 48;

  const activeNodes = getFilteredNodes();
  const countEl = document.getElementById('nodesFilteredCount');
  if (countEl) countEl.textContent = activeNodes.length + ' Config';

  if (activeNodes.length === 0) {
    container.innerHTML = `
      <div class="no-nodes-msg">
        <p>No config matched this filter.</p>
      </div>
    `;
    return;
  }

  const visibleNodes = activeNodes.slice(0, todaysignNodesState.limit);
  let html = '';
  visibleNodes.forEach((node, index) => {
    const rawUri = node.uri;
    const name = node.name || `TodaysignVPN - Node ${index + 1}`;
    const lowerType = (node.type || '').toLowerCase();

    let protoLabel = 'VLESS';
    let protoClass = 'badge-proto-vless';
    if (lowerType.includes('vmess')) {
      protoLabel = 'VMess';
      protoClass = 'badge-proto-vmess';
    } else if (lowerType.includes('trojan')) {
      protoLabel = 'Trojan';
      protoClass = 'badge-proto-trojan';
    } else if (lowerType.includes('shadowsocks') || lowerType === 'ss') {
      protoLabel = 'Shadowsocks';
      protoClass = 'badge-proto-ss';
    } else if (lowerType.includes('wireguard') || lowerType.includes('wg')) {
      protoLabel = 'WireGuard';
      protoClass = 'badge-proto-wg';
    } else if (lowerType.includes('tuic')) {
      protoLabel = 'TUIC';
      protoClass = 'badge-proto-tuic';
    }

    let transportBadge = '';
    if (lowerType.includes('ws')) {
      transportBadge = '<span class="node-badge-tag">WS</span>';
    } else if (lowerType.includes('httpupgrade')) {
      transportBadge = '<span class="node-badge-tag">HTTPUpgrade</span>';
    } else if (lowerType.includes('grpc')) {
      transportBadge = '<span class="node-badge-tag">gRPC</span>';
    } else if (lowerType.includes('xhttp')) {
      transportBadge = '<span class="node-badge-tag">XHTTP</span>';
    }

    let secBadge = '';
    if (lowerType.includes('reality')) {
      secBadge = '<span class="node-badge-tag badge-reality">Reality</span>';
    } else if (lowerType.includes('tls') || lowerType.includes('shadowtls')) {
      secBadge = '<span class="node-badge-tag badge-tls">TLS</span>';
    }

    const encodedUri = encodeURIComponent(rawUri);
    const encodedTitle = escapeHtml(name);

    html += `
      <div class="node-item-card">
        <div class="node-card-header">
          <div class="node-card-title-group">
            <span class="proto-badge ${protoClass}">${protoLabel}</span>
            <h4 class="node-remark-title" title="${escapeHtml(name)}">${escapeHtml(name)}</h4>
          </div>
          <div class="node-badges-group">
            ${transportBadge}
            ${secBadge}
          </div>
        </div>

        <div class="node-card-meta">
          <div class="node-location-tag">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="loc-icon">
              <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
              <circle cx="12" cy="10" r="3"></circle>
            </svg>
            <span>${escapeHtml(locationStr || 'Global Server')}</span>
          </div>
          ${node.note ? `<div class="node-location-tag" style="opacity:.85;font-size:.78rem">${escapeHtml(node.note)}</div>` : ''}
        </div>

        <div class="node-uri-box">
          <input type="text" class="node-uri-input" readonly value="${escapeHtml(rawUri)}">
        </div>

        <div class="node-actions-row">
          <span class="row-actions" dir="rtl">
            <button type="button" class="action-icon-button" data-action="qr-text" data-text="${encodedUri}" data-title="${encodedTitle}" aria-label="Code QR ${escapeHtml(node.name || node.type)}" title="Show code QR"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z"/></svg></button>
            <button type="button" class="action-icon-button" data-action="copy-text" data-text="${encodedUri}" aria-label="Copy ${escapeHtml(node.name || node.type)}" title="Copy link"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>
          </span>
          <span class="studio-actions">${node.xrayJson ? `<button type="button" class="studio-button" data-action="copy-text" data-text="${encodeURIComponent(node.xrayJson)}">Xray ↗</button>` : ''}${node.xrayFragmentJson ? `<button type="button" class="studio-button" data-action="copy-text" data-text="${encodeURIComponent(node.xrayFragmentJson)}" title="Xray TLS Fragment">Fragment ↗</button>` : ''}${node.singboxJson ? `<button type="button" class="studio-button" data-action="copy-text" data-text="${encodeURIComponent(node.singboxJson)}">sing-box ↗</button>` : ''}</span>
          ${node.wgConf ? `
            <a href="/todaysign/wg.conf" download="wg0.conf" class="btn-node-dl" title="Download WireGuard Profile">
              <span>.conf</span>
            </a>
          ` : ''}
        </div>
      </div>
    `;
  });

  if (activeNodes.length > visibleNodes.length) {
    html += `<div class="nodes-more-wrap"><button type="button" class="button secondary" id="loadMoreNodesBtn">Show more (${activeNodes.length - visibleNodes.length} more configs)</button></div>`;
  }
  container.innerHTML = html;
  document.getElementById('loadMoreNodesBtn')?.addEventListener('click', () => {
    todaysignNodesState.limit += 60;
    renderNodes(undefined, undefined, true);
  });
}
document.getElementById('nodeSearchInput')?.addEventListener('input', () => renderNodes(undefined, undefined, false));
document.getElementById('nodeProtoFilter')?.addEventListener('change', () => renderNodes(undefined, undefined, false));
document.getElementById('copyFilteredNodesBtn')?.addEventListener('click', () => {
  const list = getFilteredNodes().map(n => n.uri).filter(Boolean);
  if (!list.length) { showToast('No config to copy.'); return; }
  copyTextToClipboard(list.join('\n'));
});
document.getElementById('browserPingBtn')?.addEventListener('click', async () => {
  const btn = document.getElementById('browserPingBtn'), badge = document.getElementById('browserPingBadge');
  if (!btn || btn.disabled) return;
  btn.disabled = true; if (badge) { badge.hidden = false; badge.textContent = 'Testing…'; }
  const samples = [];
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    try {
      const r = await fetch('/healthz?_=' + Date.now() + '-' + i, { cache: 'no-store' });
      if (r.ok) samples.push(Math.round(performance.now() - t0));
    } catch (_) {}
  }
  btn.disabled = false;
  if (!samples.length) { if (badge) { badge.className = 'ping-quality-pill warn'; badge.textContent = 'Timeout'; } return; }
  const avg = Math.round(samples.reduce((a, b) => a + b, 0) / samples.length);
  let jit = 0;
  for (let i = 1; i < samples.length; i++) jit += Math.abs(samples[i] - samples[i - 1]);
  jit = samples.length > 1 ? Math.round(jit / (samples.length - 1)) : 0;
  const grade = avg < 180 && jit < 35 ? 'Excellent' : avg < 320 && jit < 75 ? 'Good' : 'High Jitter';
  if (badge) {
    badge.className = 'ping-quality-pill' + (grade === 'High Jitter' ? ' warn' : '');
    badge.textContent = `Ping: ${avg}ms · Jitter: ${jit}ms (${grade})`;
  }
});
document.getElementById('copyFilteredSubBtn')?.addEventListener('click', () => {
  const base = document.getElementById('urlSubUniversal')?.value;
  if (!base) { showToast('The subscription link is not ready yet.'); return; }
  const u = new URL(base, window.location.origin);
  const isp = document.getElementById('subFilterIsp')?.value || '';
  const fmt = document.getElementById('subFilterFormat')?.value || '';
  const lim = document.getElementById('subFilterLimit')?.value || '';
  if (isp) u.searchParams.set('isp', isp); else u.searchParams.delete('isp');
  if (fmt) u.searchParams.set('format', fmt); else u.searchParams.delete('format');
  if (lim) u.searchParams.set('limit', lim); else u.searchParams.delete('limit');
  copyTextToClipboard(u.href);
});

async function loadGateData() {
  try {
    const pathSegments = window.location.pathname.split('/').filter(Boolean);
    const pathPrefix = pathSegments[0] || 'todaysign';

    const data = await todaysignRequestJson('/health');
    panelData = data;
    updateTodaysignOverview(data);

    const pubPort = data.publicPort || window.location.port || '2705';
    const serverHost = data.domain || data.host || window.location.hostname;
    const locationStr = data.location || 'Global Server';

    const uptimeStr = todaysignDuration(data.uptime);

    const homeLocation = document.getElementById('homeLocation');
    if (homeLocation) homeLocation.innerText = locationStr;

    const homePort = document.getElementById('homePort');
    if (homePort) homePort.innerText = pubPort;

    const homeUptime = document.getElementById('homeUptime');
    if (homeUptime) homeUptime.innerText = uptimeStr;

    const statLocation = document.getElementById('statLocation');
    if (statLocation) statLocation.innerText = locationStr;

    const statPort = document.getElementById('statPort');
    if (statPort) statPort.innerText = pubPort;

    const statHost = document.getElementById('statHost');
    if (statHost) statHost.innerText = serverHost;

    const statUptime = document.getElementById('statUptime');
    if (statUptime) statUptime.innerText = uptimeStr;

    const nodesLocation = document.getElementById('nodesLocation');
    if (nodesLocation) nodesLocation.innerText = locationStr;

    const engines = [];
    if (data.engines?.singbox) engines.push('sing-box');
    if (data.engines?.xray) engines.push('xray');
    if (data.engines?.argo) engines.push('argo');
    const statEngines = document.getElementById('statEngines');
    if (statEngines) statEngines.innerText = engines.join(' + ') || 'No active engine';

    const unifiedUrl = data.subscriptionUrl;
    const unifiedInput = document.getElementById('urlSubUniversal');
    if (unifiedInput) unifiedInput.value = unifiedUrl || '';
    const openPage = document.getElementById('openSubscriptionPage');
    if (openPage && unifiedUrl) openPage.href = unifiedUrl;
    const fullBackup = document.getElementById('fullSystemBackup');
    if (fullBackup) fullBackup.href = '/' + pathPrefix + '/api/system/backup';

    renderNodes(data.nodes, locationStr);
    if (!data.network?.checkedAt) refreshTodaysignNetwork();

  } catch (err) {
    console.error('Failed to load gate status:', err);
    const container = document.getElementById('nodesContainer');
    if (container) {
      container.innerHTML = `
        <div class="no-nodes-msg">
          <p>Failed to load data. Check the connection and refresh the page.</p>
        </div>
      `;
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  handleRouting();
  loadGateData();
});

(function () {
  const $=id=>document.getElementById(id);
  const prefix='/' + (location.pathname.split('/').filter(Boolean)[0] || 'todaysign');
  const names={'VLESS-WS':'VLESS WS','VMess-WS':'VMess WS','Trojan-WS':'Trojan WS','Shadowsocks-WS':'Shadowsocks WS','VMess-HTTPUpgrade':'VMess HTTPUpgrade','Trojan-HTTPUpgrade':'Trojan HTTPUpgrade','VLESS-gRPC':'VLESS gRPC','VLESS-XHTTP':'VLESS XHTTP','VLESS-HTTPUpgrade':'VLESS HTTPUpgrade','VLESS-Encryption':'VLESS Encryption',Other:'Other'};
  const total=e=>(e?.up||0)+(e?.down||0);
  let loading=false,lastStamp=0;
  function render(d){
    if(!d?.ok || !d.live)return;
    const stamp=Date.parse(d.now);if(stamp<lastStamp)return;lastStamp=stamp;
    todaysignTraffic(d);updateTodaysignResources(d.system);
    for(const [id,value] of Object.entries({usageLiveUp:d.live.upBps,usageLiveDown:d.live.downBps,usageDayTotal:d.day.total,usageDayUp:d.day.up,usageDayDown:d.day.down,usageMonthTotal:d.month.used,usageMonthUp:d.month.up,usageMonthDown:d.month.down,usageAllTotal:d.allTime.total,usageAllUp:d.allTime.up,usageAllDown:d.allTime.down}))todaysignValue(id,value,id.startsWith('usageLive'));
    todaysignSet('usageMonthKey','('+d.month.key+')');
    const rows=document.createDocumentFragment();
    const cell=(row,value,bytes=false)=>{const td=document.createElement('td');td.textContent=bytes?todaysignBytes(value):value;if(bytes)td.title=Number(value).toLocaleString('en-US')+' bytes';row.append(td);};
    for(const k of d.keys.filter(k=>['VLESS-WS','VMess-WS'].includes(k)||total(d.allTime.per[k])>0||d.active[k]>0)){
      const tr=document.createElement('tr'),m=d.month.per[k]||{};
      cell(tr,names[k]||k);cell(tr,d.active[k]||0);
      for(const value of [total(d.day.per[k]),m.up||0,m.down||0,total(m),total(d.allTime.per[k])])cell(tr,value,true);
      rows.append(tr);
    }
    $('usageRows').replaceChildren(rows);
    const foot=document.createElement('tr');cell(foot,'Total');cell(foot,d.connections?.tunnels||0);
    for(const value of [d.day.total,d.month.up,d.month.down,d.month.total,d.allTime.total])cell(foot,value,true);
    $('usageFoot').replaceChildren(foot);
    if(d.month.baseBytes){const tr=document.createElement('tr');const td=document.createElement('td');td.colSpan=5;td.textContent='Saved monthly adjustment';tr.append(td);cell(tr,d.month.baseBytes,true);cell(tr,'—');$('usageFoot').append(tr);}
    const box=$('usageLimit');box.hidden=!d.limit;
    if(d.limit){
      const pct=Math.max(0,d.limit.pct);box.classList.toggle('is-warn',pct>=80);box.classList.toggle('is-over',pct>=100);
      todaysignSet('usageLimitText',todaysignBytes(d.limit.used)+' / '+todaysignBytes(d.limit.bytes));todaysignSet('usageLimitPct',pct.toFixed(1)+'%');
      $('usageBar').style.width=Math.min(100,pct)+'%';todaysignSet('usageLimitMsg','Remaining: '+todaysignBytes(d.limit.remaining));
    }
    document.querySelectorAll('[data-page="usage"]').forEach(a=>{
      let dot=a.querySelector('.usage-nav-dot');
      if(d.limit?.pct>=80){if(!dot){dot=document.createElement('span');dot.className='usage-nav-dot';a.append(dot);}dot.classList.toggle('over',d.limit.pct>=100);}else dot?.remove();
    });
    todaysignSet('trafficUpdated','Updated: '+new Date(d.now).toLocaleTimeString('en-US'));
  }
  async function load(){
    if(loading)return;loading=true;
    try{render(await todaysignRequestJson(prefix+'/api/traffic',{timeoutMs:15000}));}
    catch(_){for(const id of ['usageLiveUp','usageLiveDown','overviewUp','overviewDown'])todaysignSet(id,'—');todaysignSet('trafficUpdated','Failed to load stats; previous numbers are not up to date.');}
    finally{loading=false;}
  }
  const active=()=>navigator.onLine!==false&&document.visibilityState==='visible'&&($('viewHome')?.classList.contains('active')||$('viewUsage')?.classList.contains('active'));
  setInterval(()=>{if(active())load();},5000);
  window.addEventListener('hashchange',()=>{if(active())load();});
  document.addEventListener('visibilitychange',()=>{if(active())load();});
  window.addEventListener('todaysign-refresh',load);
  window.addEventListener('online',()=>{if(active())load();});
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',load);else load();
})();

const todaysignSet = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value; };
function todaysignBytes(value, speed = false) {
  if(value===null||value===undefined||!Number.isFinite(Number(value)))return '—';
  let n=Math.abs(Number(value)),i=0;const units=['B','KiB','MiB','GiB','TiB'];
  while(n>=1024&&i<units.length-1){n/=1024;i++;}
  return (Number(value)<0?'-':'')+n.toLocaleString('en-US',{maximumFractionDigits:i?2:0})+' '+units[i]+(speed?'/s':'');
}
function todaysignValue(id,value,speed=false){
  todaysignSet(id,todaysignBytes(value,speed));const e=document.getElementById(id);
  if(e)e.title=value!==null&&value!==undefined&&Number.isFinite(Number(value))?Number(value).toLocaleString('en-US',{maximumFractionDigits:2})+' bytes'+(speed?'/s':''):'';
}
function todaysignDuration(seconds) {
  if(seconds===null||seconds===undefined||!Number.isFinite(Number(seconds)))return '—';
  const s=Math.max(0,Math.floor(seconds)),d=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60);
  return (d?d+'d ':'')+(h?h+'h ':'')+m+'m '+(s%60)+'s';
}
let todaysignResourceStamp=0;
function updateTodaysignResources(system){
  if(!system||system.sampledAt<todaysignResourceStamp)return;todaysignResourceStamp=system.sampledAt;
  const memory=system.memory||{};
  todaysignSet('overviewCores',system.cores??'—');todaysignSet('homeUptime',todaysignDuration(system.panelUptime));
  todaysignSet('systemUptime',todaysignDuration(system.uptime));todaysignSet('systemUptimeLabel',system.uptimeScope==='container'?'Runtime uptime':'Host uptime');
  todaysignSet('memoryScope',memory.scope==='host'?'Host memory':'Runtime memory');
  todaysignValue('processMemory',system.processRss);todaysignValue('memoryUsed',memory.used);
  todaysignSet('memoryTotal',memory.total?'/ '+todaysignBytes(memory.total):'Cap not available');
  const pct=memory.total>0&&memory.used!==null?memory.used/memory.total*100:null;
  todaysignSet('memoryPercent',pct===null?'—':pct.toFixed(0)+'%');
  document.getElementById('memoryRing')?.style.setProperty('--pct',pct===null?0:Math.min(100,Math.max(0,pct)));
}
function updateTodaysignOverview(data) {
  if (!data || !data.ok) return;
  const system = data.system || {}, memory = system.memory || {};
  const enabled = data.enabled || {}, engines = data.engines || {};
  const nodes = (data.nodes || []).filter(n => n && n.uri);
  todaysignSet('overviewHost', data.publicEndpoint?.host || data.domain || data.host || '—');
  todaysignSet('serverPlatform', system.os || '—');
  todaysignSet('overviewPlatform', system.platform || '—');
  todaysignSet('homeLocation', data.location || '—');
  todaysignSet('homePort', data.publicEndpoint?.port || data.publicPort || '—');
  todaysignSet('statUptime', todaysignDuration(data.uptime));
  todaysignSet('overviewNodes', nodes.length);
  updateTodaysignResources(system);
  updateTodaysignNetwork(data.network);
  updateTodaysignPublicAddress(data);
  const singEnabled = Object.entries(enabled).some(([key, val]) => val && !['argo', 'vlessXhttp'].includes(key));
  [['engineSingbox', engines.singbox, singEnabled], ['engineXray', engines.xray, enabled.vlessXhttp], ['engineArgo', engines.argo, enabled.argo]].forEach(([id, running, configured]) => {
    const el = document.getElementById(id);
    if (el) { el.textContent = running ? 'Running' : configured ? 'Stopped' : 'Disabled'; el.classList.toggle('running', !!running); }
  });
  const active = Object.values(engines).filter(Boolean).length;
  todaysignSet('engineCount', active + ' / 3 Active');
  todaysignSet('statEngines', active ? Object.keys(engines).filter(key => engines[key]).join(' + ') : 'No active engine');
  todaysignSet('connectionLabel', active ? 'Active service' : 'Panel available');
  document.getElementById('connectionState')?.classList.remove('offline');
  document.getElementById('serverIndicator')?.style.setProperty('background', 'var(--primary-red)');
  todaysignSet('overviewUpdated', 'Last fetched: ' + new Date().toLocaleTimeString('en-US', {hour: '2-digit', minute: '2-digit'}));
  const grouped = new Map();
  for (const node of nodes) {
    const type = String(node.type || 'OTHER').replace(/-/g, ' ').toUpperCase();
    grouped.set(type, (grouped.get(type) || 0) + 1);
  }
  const protocolGrid = document.getElementById('protocolGrid');
  if (protocolGrid) {
    protocolGrid.replaceChildren();
    for (const [name, count] of grouped) {
      const item = document.createElement('div'); item.className = 'protocol-item';
      const dot = document.createElement('span'); dot.className = 'status-dot';
      const label = document.createElement('strong'); label.textContent = name;
      const total = document.createElement('span'); total.textContent = count + ' Config';
      item.append(dot, label, total); protocolGrid.append(item);
    }
    if (!grouped.size) { const message = document.createElement('p'); message.className = 'muted'; message.textContent = 'No config available.'; protocolGrid.append(message); }
  }
  todaysignSet('protocolCount', grouped.size + ' Connection type');
  const encToggle = document.getElementById('vlessEncryptionToggle');
  if (encToggle && data.vlessEncryption) {
    encToggle.checked = !!data.vlessEncryption.enabled;
    encToggle.disabled = !!data.vlessEncryption.envForced;
    todaysignSet('vlessEncryptionStatus', data.vlessEncryption.envForced
      ? 'Fixed by the ENABLE_VLESS_ENCRYPTION environment variable on this host.'
      : data.vlessEncryption.enabled
        ? (data.vlessEncryption.active ? 'Active: plain VLESS links carry VLESS Encryption. Refresh the subscription in the app.' : 'On, but the Xray encryption engine is not running; plain links are served for now.')
        : 'Off: plain VLESS links are served (current Xray apps may refuse them on a public address).');
  }
}

function updateTodaysignPublicAddress(data) {
  const detected = data?.publicEndpoint || data?.detected || null;
  if (detected) {
    todaysignSet('publicEndpointUrl', detected.url || '—');
    todaysignSet('publicEndpointSource', detected.source || '—');
    todaysignSet('networkEndpoint', detected.url || '—');
  }
  const input = document.getElementById('publicAddressInput');
  const override = data?.publicAddressOverride ?? data?.address;
  if (input && override !== undefined && document.activeElement !== input) input.value = override || '';
  if (data?.publicAddressEnvForced || data?.envForced) {
    todaysignSet('publicAddressStatus', 'Fixed by environment variables (PUBLIC_URL / PUBLIC_HOST) on this host; the field below is ignored until they are removed.');
    if (input) input.disabled = true;
    const save = document.getElementById('savePublicAddress');
    if (save) save.disabled = true;
  }
}
document.getElementById('savePublicAddress')?.addEventListener('click', async () => {
  const input = document.getElementById('publicAddressInput');
  const button = document.getElementById('savePublicAddress');
  if (!input || !button) return;
  button.disabled = true;
  try {
    const prefix = '/' + (location.pathname.split('/').filter(Boolean)[0] || 'todaysign');
    const result = await todaysignRequestJson(prefix + '/api/settings/public-address', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-todaysign-Req': '1' },
      body: JSON.stringify({ address: input.value.trim() }), timeoutMs: 30000
    });
    input.value = result.address || '';
    updateTodaysignPublicAddress(result);
    todaysignSet('publicAddressStatus', result.address
      ? 'Saved. Configs and the subscription link now use this address; refresh the subscription in the app.'
      : 'Cleared. Automatic detection is active again; refresh the subscription in the app.');
    showToast('Changes applied.');
    if (typeof todaysignRefresh === 'function') todaysignRefresh();
  } catch (error) {
    todaysignSet('publicAddressStatus', error.message || 'Failed to load data.');
    showToast(error.message || 'Failed to load data.');
  } finally { button.disabled = false; }
});
let todaysignNetworkLoading = false;
function updateTodaysignNetwork(report) {
  if (!report || todaysignNetworkLoading) return;
  todaysignSet('networkState', {pending:'Waiting for check',ok:'Server check OK',warning:'Needs check',error:'Problem with the public address'}[report.state] || '—');
  todaysignSet('networkSummary', report.message || '');
  todaysignSet('networkEndpoint', report.publicEndpoint?.url || report.endpoint || 'Not set yet');
  if (report.publicEndpoint) { todaysignSet('publicEndpointUrl', report.publicEndpoint.url); todaysignSet('publicEndpointSource', report.publicEndpoint.source || '—'); }
  const list = document.getElementById('networkChecks');
  if (list) {
    list.replaceChildren();
    for (const check of report.checks || []) {
      const item = document.createElement('li');
      item.dataset.state = check.state; item.textContent = check.message;
      list.append(item);
    }
  }
}
async function refreshTodaysignNetwork() {
  if (todaysignNetworkLoading) return;
  const button = document.getElementById('checkNetwork');
  if (navigator.onLine === false) { todaysignSet('networkSummary', 'You are offline; reconnect and try the check again.'); return; }
  todaysignNetworkLoading = true;
  const originalLabel = button ? button.textContent : '';
  if (button) { button.disabled = true; button.classList.add('busy'); button.textContent = 'Checking…'; }
  todaysignSet('networkState', 'Checking…');
  todaysignSet('networkSummary', 'Checking public address and connection…');
  try {
    const prefix = '/' + (location.pathname.split('/').filter(Boolean)[0] || 'todaysign');
    const report = await todaysignRequestJson(prefix + '/api/network?force=1', {timeoutMs:45000});
    todaysignNetworkLoading = false;
    updateTodaysignNetwork(report);
    const when = report.checkedAt ? new Date(report.checkedAt).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit', second:'2-digit'}) : '';
    if (when) todaysignSet('networkSummary', (report.message || '') + ' Last checked: ' + when);
    showToast('Connection check finished.');
  } catch (error) {
    todaysignSet('networkState', 'Check failed');
    todaysignSet('networkSummary', 'Check failed: ' + (error.message || 'Report not received; check the connection and try again.'));
    showToast('Connection check failed.');
  } finally {
    todaysignNetworkLoading = false;
    if (button) { button.disabled = false; button.classList.remove('busy'); button.textContent = originalLabel || 'Check address and connection'; }
  }
}
document.getElementById('checkNetwork')?.addEventListener('click', refreshTodaysignNetwork);
document.getElementById('vlessEncryptionToggle')?.addEventListener('change', async (event) => {
  const toggle = event.target;
  toggle.disabled = true;
  try {
    const prefix = '/' + (location.pathname.split('/').filter(Boolean)[0] || 'todaysign');
    const result = await todaysignRequestJson(prefix + '/api/settings/vless-encryption', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-todaysign-Req': '1' },
      body: JSON.stringify({ enabled: toggle.checked }), timeoutMs: 60000
    });
    toggle.checked = !!result.enabled;
    todaysignSet('vlessEncryptionStatus', result.enabled
      ? (result.active ? 'Active: plain VLESS links carry VLESS Encryption. Refresh the subscription in the app.' : 'On, but the Xray encryption engine is not running; plain links are served for now.')
      : 'Off: plain VLESS links are served (current Xray apps may refuse them on a public address).');
    showToast('Changes applied.');
    if (typeof todaysignRefresh === 'function') todaysignRefresh();
  } catch (error) {
    toggle.checked = !toggle.checked;
    showToast(error.message || 'Failed to load data.');
  } finally { toggle.disabled = false; }
});
function todaysignTraffic(data) {
  if(!data?.ok||!data.live)return;
  todaysignValue('overviewUp',data.live.upBps,true);todaysignValue('overviewDown',data.live.downBps,true);
  todaysignValue('overviewSent',data.day.up);todaysignValue('overviewReceived',data.day.down);todaysignValue('overviewMonth',data.month.used);
  todaysignSet('overviewConnections',data.connections?.accounts??'—');
  todaysignSet('overviewTunnels',(data.connections?.tunnels??0)+' Open tunnel');
  const points=data.live.samples||[],latest=points.at(-1)?.t||Date.parse(data.now),start=latest-60000;
  const visible=points.filter(p=>p.t>=start),peak=Math.max(1,...visible.flatMap(p=>[p.upBps,p.downBps]));
  const line=key=>visible.map((p,i)=>((i===0||p.t-visible[i-1].t>3500)?'M':'L')+Math.max(0,(p.t-start)*500/60000).toFixed(1)+','+(100-p[key]/peak*90).toFixed(1)).join(' ');
  document.getElementById('chartUp')?.setAttribute('d',line('upBps'));document.getElementById('chartDown')?.setAttribute('d',line('downBps'));
  document.getElementById('chartArea')?.setAttribute('d','');
  const empty=document.getElementById('chartEmpty');if(empty)empty.hidden=visible.some(p=>p.upBps>0||p.downBps>0);
}
function todaysignPageTitle(page) {
  const pages = {
    home: ['Panel overview', 'Connection status, services and traffic usage; all at a glance.', 'Overview'],
    subs: ['Subscription links', 'One link to import all configs into your preferred app.', 'Subscriptions'],
    nodes: ['Connection configs', 'Choose the config you want, copy it or code QR scan it.', 'Configs'],
    studio: ['Connection customization', 'Build an advanced config, save it into the subscription, or connect the panel outbound to another server.', 'Customize'],
    users: ['User management', 'Create independent subscriptions, set volume and time, and track each user usage.', 'Users'],
    usage: ['Traffic usage', 'Follow today usage, this month, and per-protocol traffic details.', 'Traffic']
  };
  const [title, description, breadcrumb] = pages[page] || pages.home;
  todaysignSet('pageTitle', title); todaysignSet('pageDescription', description); todaysignSet('breadcrumbPage', breadcrumb);
  document.querySelectorAll('.nav-link,.mob-link').forEach(link => {
    if (link.dataset.page === page) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  });
}
let todaysignOverviewLoading = false;
async function todaysignRefresh() {
  if (todaysignOverviewLoading || navigator.onLine === false) return;
  todaysignOverviewLoading = true;
  const button = document.getElementById('refreshOverview');
  if (button) { button.disabled = true; button.classList.add('busy'); }
  try {
    const data = await todaysignRequestJson('/health');
    panelData = data;
    updateTodaysignOverview(data);
    renderNodes(data.nodes, data.location, true);
  } catch (error) {
    if (error.status === 401) { window.location.assign('/' + (location.pathname.split('/').filter(Boolean)[0] || 'todaysign') + '/login'); return; }
    if (error.status === 503) { todaysignSet('overviewUpdated', 'Server is busy; try again in a few seconds.'); return; }
    todaysignSet('connectionLabel', 'Connection is offline');
    document.getElementById('connectionState')?.classList.add('offline');
    todaysignSet('overviewUpdated', 'Failed to load status; try again.');
  } finally { todaysignOverviewLoading = false; if (button) { button.disabled = false; button.classList.remove('busy'); } }
}
document.getElementById('refreshOverview')?.addEventListener('click', async () => { await todaysignRefresh(); window.dispatchEvent(new Event('todaysign-refresh')); });
document.getElementById('drawerScrim')?.addEventListener('click', () => toggleDrawer(false));
setInterval(() => { if (document.visibilityState === 'visible' && document.getElementById('viewHome')?.classList.contains('active')) todaysignRefresh(); }, 30000);
window.addEventListener('online', () => { todaysignRefresh(); });

window.addEventListener("resize", () => toggleDrawer(false));
