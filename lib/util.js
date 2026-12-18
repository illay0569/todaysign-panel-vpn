'use strict';
const crypto = require('node:crypto');

const GB = 1024 ** 3;
const now = () => Date.now();
const uid = (n = 16) => crypto.randomBytes(n).toString('hex');
const uuid = () => crypto.randomUUID();
const randPassword = (n = 16) => crypto.randomBytes(n).toString('base64url').slice(0, n);
const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');
const b64url = (buf) => Buffer.from(buf).toString('base64url');

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  const u = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return n.toFixed(n >= 100 ? 0 : n >= 10 ? 1 : 2) + ' ' + u[i];
}
// X25519 keypair as base64url raw keys (Xray REALITY format) or base64 (WireGuard format)
function x25519Keypair(encoding = 'base64url') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const pubDer = publicKey.export({ type: 'spki', format: 'der' });
  const privDer = privateKey.export({ type: 'pkcs8', format: 'der' });
  const pub = pubDer.subarray(pubDer.length - 32);
  const priv = privDer.subarray(privDer.length - 32);
  return { publicKey: pub.toString(encoding), privateKey: priv.toString(encoding) };
}
function shortId() { return crypto.randomBytes(4).toString('hex'); }

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function int(v, d = 0) { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; }
function num(v, d = 0) { const n = parseFloat(v); return Number.isFinite(n) ? n : d; }
function bool(v) { return v === true || v === 1 || v === '1' || v === 'true'; }

module.exports = { GB, now, uid, uuid, randPassword, b64, b64url, esc, fmtBytes, x25519Keypair, shortId, HttpError, int, num, bool };
