'use strict';

const crypto = require('crypto');
const env = require('../config/env');

function b64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function b64UrlDecode(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const norm = str.replace(/-/g, '+').replace(/_/g, '/') + pad;
  return Buffer.from(norm, 'base64').toString('utf8');
}

function signJwt(payload, ttlSeconds = env.JWT_TTL_SECONDS) {
  const nowMs = Date.now();
  const now = Math.floor(nowMs / 1000);
  const header = b64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  // Fractional-second iat preserves millisecond ordering against
  // users.tokens_valid_after, so a token issued immediately after a
  // password change is not mistaken for a pre-change token.
  const body = b64UrlEncode(JSON.stringify({ ...payload, iat: nowMs / 1000, exp: now + ttlSeconds }));
  const sig = crypto
    .createHmac('sha256', env.JWT_SECRET)
    .update(`${header}.${body}`)
    .digest();
  return `${header}.${body}.${b64UrlEncode(sig)}`;
}

function verifyJwt(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = b64UrlEncode(
    crypto.createHmac('sha256', env.JWT_SECRET).update(`${header}.${body}`).digest(),
  );
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(b64UrlDecode(body));
    if (typeof parsed.exp === 'number' && parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

function hashToken(raw) {
  return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

module.exports = { signJwt, verifyJwt, randomToken, hashToken };
