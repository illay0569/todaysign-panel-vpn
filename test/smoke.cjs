/* Smoke test: boots the panel on ONE port, setup/login, user CRUD,
   subscription (base64 + Subscription-Userinfo + browser info page),
   earth asset, design-2 CSS. Run: node test/smoke.cjs */
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');

const PORT = 18097;
const base = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'todaysign-v3-'));
let passed = 0;
const ok = (name, cond) => { assert(cond, name); passed++; console.log('ok -', name); };

async function main() {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], {
    env: { ...process.env, PORT: String(PORT), todaysign_DATA_DIR: dataDir, todaysign_UPDATE_REPO: 'off' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  try {
    // wait for healthz (engines may download on first boot)
    let up = false;
    for (let i = 0; i < 180 && !up; i++) {
      try { const r = await fetch(base + '/healthz'); up = r.status === 200; } catch {}
      if (!up) await new Promise(r => setTimeout(r, 1000));
    }
    ok('panel answers on single port ' + PORT, up);

    const loginPage = await (await fetch(base + '/todaysign/login')).text();
    ok('setup page is English design-2 with earth', loginPage.includes('Panel setup') && loginPage.includes('earth.jpg') && loginPage.includes('lang="en"'));

    const setup = await fetch(base + '/todaysign/login', {
      method: 'POST', redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'password=smoke-test-pass&confirm=smoke-test-pass',
    });
    ok('setup creates admin and redirects', setup.status === 302);
    const cookie = (setup.headers.get('set-cookie') || '').split(';')[0];
    ok('session cookie issued', cookie.includes('todaysign_session='));
    const auth = { Cookie: cookie };

    const panel = await (await fetch(base + '/todaysign', { headers: auth })).text();
    ok('panel HTML English + earth hero', panel.includes('earth-hero') && panel.includes('Overview') && !/[\u0600-\u06FF]/.test(panel.replace(/<script[\s\S]*?<\/script>/g, '')));
    const css = await (await fetch(base + '/todaysign-assets/app.css')).text();
    ok('design-2 CSS (#F5F2EC, black pills)', css.includes('#F5F2EC') && css.includes('border-radius:999px'));
    ok('mobile polish CSS (compact hero/nav)', css.includes('Mobile polish (v2.1.1)') && css.includes('grid-template-areas:"text earth"') && css.includes('.mob-link{flex:1 1 0'));
    const usersCss = await (await fetch(base + '/todaysign-assets/users.css')).text();
    ok('mobile users grid (actions + counters)', usersCss.includes('.users-counter-grid{grid-template-columns:repeat(3,1fr)') && usersCss.includes('#createUser{grid-column:1/-1'));
    const earth = await fetch(base + '/todaysign-assets/earth.jpg');
    ok('earth.jpg served as jpeg', earth.status === 200 && (earth.headers.get('content-type') || '').includes('image/jpeg') && (await earth.arrayBuffer()).byteLength > 50000);

    // user CRUD
    const create = await fetch(base + '/todaysign/api/users', {
      method: 'POST', headers: { ...auth, 'Content-Type': 'application/json', 'X-todaysign-Req': '1' },
      body: JSON.stringify({ name: 'Smoke User', limitGB: 10, durationDays: 30, startMode: 'now', resetDays: 0, enabled: true, note: '', protocols: ['vless', 'vmess', 'trojan', 'shadowsocks'] }),
    });
    const created = await create.json();
    ok('create user', create.status < 300 && created.ok !== false);
    const list = await (await fetch(base + '/todaysign/api/users', { headers: auth })).json();
    const user = (list.items || []).find(u => u.name === 'Smoke User');
    ok('list users contains new user with subscriptionUrl', !!user && !!user.subscriptionUrl);

    // subscription: app fetch (base64 + userinfo header)
    const subUrl = new URL(user.subscriptionUrl, base);
    const sub = await fetch(base + subUrl.pathname + subUrl.search, { headers: { 'User-Agent': 'v2rayNG/1.8' } });
    const subBody = await sub.text();
    ok('subscription-userinfo header present', (sub.headers.get('subscription-userinfo') || '').includes('total='));
    let decoded = '';
    try { decoded = Buffer.from(subBody.trim(), 'base64').toString('utf8'); } catch {}
    ok('subscription is base64 with proxy links', /(vless|vmess|trojan|ss):\/\//.test(decoded));

    // subscription: browser info page (same UI)
    const info = await fetch(base + subUrl.pathname + subUrl.search, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'text/html' } });
    const infoBody = await info.text();
    ok('browser subscription info page (English, earth)', infoBody.includes('subscription-shell') && infoBody.includes('earth.jpg') && infoBody.includes('Your subscription'));

    // VLESS Encryption (v2.2.0): default on for plain VLESS, settings toggle
    const vlessLinks = decoded.split('\n').filter(l => l.startsWith('vless://'));
    ok('plain VLESS subscription links carry VLESS Encryption', vlessLinks.length > 0 && vlessLinks.every(l => l.includes('encryption=mlkem768x25519plus.')));
    const encStatus = await (await fetch(base + '/todaysign/api/settings/vless-encryption', { headers: auth })).json();
    ok('vless encryption status enabled+active by default', encStatus.enabled === true && encStatus.active === true);
    const setEnc = async enabled => (await fetch(base + '/todaysign/api/settings/vless-encryption', {
      method: 'POST', headers: { ...auth, 'Content-Type': 'application/json', 'X-todaysign-Req': '1' },
      body: JSON.stringify({ enabled })
    })).json();
    const fetchVless = async () => {
      const body = await (await fetch(base + subUrl.pathname + subUrl.search, { headers: { 'User-Agent': 'v2rayNG/1.8' } })).text();
      return Buffer.from(body.trim(), 'base64').toString('utf8').split('\n').filter(l => l.startsWith('vless://'));
    };
    ok('toggle off applies', (await setEnc(false)).enabled === false);
    ok('toggle off: subscription VLESS links are plain', (await fetchVless()).every(l => l.includes('encryption=none')));
    const backOn = await setEnc(true);
    ok('toggle on applies and decryptor active', backOn.enabled === true && backOn.active === true);
    ok('toggle on: subscription VLESS links encrypted again', (await fetchVless()).every(l => l.includes('encryption=mlkem768x25519plus.')));
    const clashYaml = await (await fetch(base + subUrl.pathname + '?format=clash', { headers: auth })).text();
    ok('clash subscription carries encryption field', clashYaml.includes('encryption:') && clashYaml.includes('mlkem768x25519plus.'));
    const singboxJson = await (await fetch(base + subUrl.pathname + '?format=singbox', { headers: auth })).text();
    ok('sing-box subscription has no encryption field (unsupported there)', !singboxJson.includes('mlkem768x25519plus'));
    const fragmentJson = await (await fetch(base + subUrl.pathname + '?format=fragment', { headers: auth })).text();
    ok('xray fragment subscription carries encryption', fragmentJson.includes('mlkem768x25519plus.'));

    // delete user
    const del = await fetch(base + '/todaysign/api/users/' + user.id, {
      method: 'DELETE', headers: { ...auth, 'Content-Type': 'application/json', 'X-todaysign-Req': '1' },
      body: JSON.stringify({ revision: user.revision }),
    }).catch(() => null);
    console.log('delete attempt status:', del && del.status);
    const list2 = await (await fetch(base + '/todaysign/api/users', { headers: auth })).json();
    ok('user deleted (or action endpoint differs - see log)', !(list2.items || []).some(u => u.name === 'Smoke User'));


    // network check button regression (v2.1.2): force re-check, not 60s cache
    const net1 = await (await fetch(base + '/todaysign/api/network?force=1', { headers: auth })).json();
    ok('network check endpoint returns report', net1.ok === true && !!net1.checkedAt && Array.isArray(net1.checks));
    await new Promise(r => setTimeout(r, 1100));
    const net2 = await (await fetch(base + '/todaysign/api/network?force=1', { headers: auth })).json();
    ok('forced network re-check is fresh (checkedAt advances)', net2.checkedAt > net1.checkedAt);
    const appJs = await (await fetch(base + '/todaysign-assets/app.js')).text();
    ok('check button wiring: force + loading feedback', appJs.includes('/api/network?force=1') && appJs.includes('Checking public address') && appJs.includes('Last checked:'));

    // themes + Persian language (v2.1.0)
    const controlsJs = await (await fetch(base + '/todaysign-assets/controls.js')).text();
    ok('theme engine: light/dark/ocean/forest/auto', ['light','dark','ocean','forest','auto'].every(t => controlsJs.includes("'"+t+"'")) && controlsJs.includes('prefers-color-scheme'));
    ok('Persian dictionary + RTL + Jalali in engine', controlsJs.includes('نمای کلی') && controlsJs.includes("'rtl'") && controlsJs.includes('fa-IR-u-ca-persian') && controlsJs.includes('todaysign-lang'));
    const controlsCss = await (await fetch(base + '/todaysign-assets/controls.css')).text();
    ok('theme CSS vars + RTL rules + Vazirmatn', controlsCss.includes('[data-theme="dark"]') && controlsCss.includes('[data-theme="ocean"]') && controlsCss.includes('[dir="rtl"]') && controlsCss.includes('Vazirmatn'));
    const font = await fetch(base + '/todaysign-assets/fonts/Vazirmatn.woff2');
    ok('Vazirmatn font served locally', font.status === 200 && (await font.arrayBuffer()).byteLength > 50000);
    ok('login page loads theme/lang engine', loginPage.includes('controls.js') && loginPage.includes('todaysign-theme'));
// in-panel update: default repo + mocked release check (no network)
{
  const createPanelUpdates = require('../scripts/panel-updates.cjs');
  const { Manager, REPO } = createPanelUpdates();
  ok('update repo defaults to illay0569/todaysign-panel-vpn', REPO === 'illay0569/todaysign-panel-vpn');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'todaysign-upd-'));
  const mgr = new Manager({ current: '2.1.2', entry: path.join(__dirname, '..', 'index.js'), dataDir: dir,
    fetchRelease: async () => ({ tag_name: 'v2.2.0', draft: false, prerelease: false, assets: [] }) });
  await mgr.check(true);
  const st = mgr.status();
  ok('mocked update check finds newer + zipball asset', st.latest === '2.2.0' && st.newer === true && mgr.available.asset.browser_download_url.includes('/zipball/v2.2.0'));
}
    console.log(`\n${passed} smoke checks passed`);
  } catch (e) {
    console.error('SMOKE FAILED:', e.message);
    console.error('--- server log tail ---\n' + log.slice(-3000));
    process.exitCode = 1;

  } finally {
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 3000).unref();
  }
}
main();
