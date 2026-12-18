'use strict';
// Telegram / Discord notifications. Tokens are entered by the admin in panel
// settings and stored in the local DB only; never hardcoded, never logged.
async function sendTelegram(settings, text) {
  const token = (settings.tg_token || '').trim();
  const chatId = (settings.tg_chat_id || '').trim();
  if (!token || !chatId) return { ok: false, error: 'Telegram token/chat ID not set' };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: !!data.ok, error: data.description || (res.ok ? '' : 'HTTP ' + res.status) };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}
async function sendTelegramDocument(settings, filename, buffer, caption) {
  const token = (settings.tg_token || '').trim();
  const chatId = (settings.tg_chat_id || '').trim();
  if (!token || !chatId) return { ok: false, error: 'Telegram token/chat ID not set' };
  try {
    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', caption || '');
    form.append('document', new Blob([buffer]), filename);
    const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
      method: 'POST', body: form, signal: AbortSignal.timeout(30000),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: !!data.ok, error: data.description || (res.ok ? '' : 'HTTP ' + res.status) };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}
async function sendDiscord(settings, text) {
  const url = (settings.discord_webhook || '').trim();
  if (!url) return { ok: false, error: 'Discord webhook not set' };
  try {
    const res = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: text.slice(0, 1900) }),
      signal: AbortSignal.timeout(10000),
    });
    return { ok: res.ok, error: res.ok ? '' : 'HTTP ' + res.status };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}
// kind: login | expiry | traffic | xray | test
async function notify(settings, kind, text, log) {
  const toggle = { login: 'tg_notify_login', expiry: 'tg_notify_expiry', traffic: 'tg_notify_traffic', xray: 'tg_notify_xray' }[kind];
  if (toggle && settings[toggle] !== '1') return;
  const msg = '🔔 Today Sign Panel\n' + text;
  const jobs = [];
  if (settings.tg_token && settings.tg_chat_id) jobs.push(sendTelegram(settings, msg));
  if (settings.discord_webhook) jobs.push(sendDiscord(settings, msg));
  const results = await Promise.allSettled(jobs);
  for (const r of results) {
    if (r.status === 'fulfilled' && !r.value.ok && log) log('notify failed: ' + r.value.error);
    if (r.status === 'rejected' && log) log('notify failed: ' + r.reason);
  }
}
module.exports = { sendTelegram, sendTelegramDocument, sendDiscord, notify };
