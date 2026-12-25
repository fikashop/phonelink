'use strict';

const crypto = require('crypto');
const { URL } = require('url');
const { verifyJwt, hashToken } = require('./jwt');
const usersRepo = require('../db/repositories/usersRepo');
const apiKeysRepo = require('../db/repositories/apiKeysRepo');

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function parseJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('request body too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function extractBearer(req) {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const url = new URL(req.url, 'http://localhost');
  return url.searchParams.get('token') || '';
}

async function resolveUserFromToken(token) {
  const claims = verifyJwt(token);
  if (!claims || !claims.sub) return null;
  const user = await usersRepo.findById(claims.sub);
  if (!user || !user.is_active) return null;
  // Tokens minted before the last password change are revoked.
  if (user.tokens_valid_after && claims.iat && claims.iat * 1000 < user.tokens_valid_after) return null;
  return user;
}

// Developer API keys are only accepted from the Authorization header — never
// from a ?token= query string, which would leak into logs and proxies.
function extractHeaderBearer(req) {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

async function resolveApiKey(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('plk_')) return null;
  const parts = raw.split('_');
  if (parts.length !== 3 || !parts[1] || !parts[2]) return null;
  const row = await apiKeysRepo.findByPrefix(parts[1]);
  if (!row || row.revoked_at) return null;
  if (row.expires_at && row.expires_at <= Date.now()) return null;
  const expected = Buffer.from(row.key_hash);
  const actual = Buffer.from(hashToken(raw));
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
  const user = await usersRepo.findById(row.user_id);
  if (!user || !user.is_active) return null;
  await apiKeysRepo.touchLastUsed(row.id);
  return { user, apiKey: row, scopes: apiKeysRepo.parseScopes(row) };
}

// A principal is either a browser JWT session or a developer API key.
// requireAuth (below) accepts both and returns the owning user row for
// backwards compatibility; the full principal is stashed on req.principal.
async function resolvePrincipal(req) {
  const token = extractBearer(req);
  const jwtUser = await resolveUserFromToken(token);
  if (jwtUser) {
    return { user: jwtUser, authType: 'jwt', apiKey: null, scopes: [] };
  }
  const keyPrincipal = await resolveApiKey(extractHeaderBearer(req));
  if (keyPrincipal) {
    return { user: keyPrincipal.user, authType: 'api_key', apiKey: keyPrincipal.apiKey, scopes: keyPrincipal.scopes };
  }
  return null;
}

function getPrincipal(req) {
  return req.principal || null;
}

function hasScope(req, scope) {
  const principal = getPrincipal(req);
  if (!principal) return false;
  if (principal.authType === 'jwt') return true;
  return principal.scopes.includes(scope);
}

async function requireAuth(req, res) {
  const principal = await resolvePrincipal(req);
  if (!principal) {
    sendJson(res, 401, { error: 'authentication required' });
    return null;
  }
  req.principal = principal;
  return principal.user;
}

// Sensitive/account routes (key management, pairing, password change) are
// JWT-session only: an API key must never mint/revoke keys or take over an
// account, even though it acts as the user for device reads/commands.
async function requireJwt(req, res) {
  const principal = await resolvePrincipal(req);
  if (!principal) {
    sendJson(res, 401, { error: 'authentication required' });
    return null;
  }
  if (principal.authType !== 'jwt') {
    sendJson(res, 403, { error: 'API keys cannot perform this action — sign in with your account session' });
    return null;
  }
  req.principal = principal;
  return principal.user;
}

function requireScope(req, res, scope, message) {
  if (hasScope(req, scope)) return true;
  sendJson(res, 403, { error: message || `API key requires the ${scope} scope` });
  return false;
}

async function requireTopAdmin(req, res) {
  const user = await requireJwt(req, res);
  if (!user) return null;
  if (user.role !== 'top_admin') {
    sendJson(res, 403, { error: 'top admin privileges required' });
    return null;
  }
  return user;
}

function canAccessDevice(user, device) {
  if (!user || !device) return false;
  if (user.role === 'top_admin') return true;
  return device.admin_id === user.id;
}

module.exports = {
  sendJson,
  parseJsonBody,
  extractBearer,
  extractHeaderBearer,
  resolveUserFromToken,
  resolveApiKey,
  resolvePrincipal,
  getPrincipal,
  hasScope,
  requireAuth,
  requireJwt,
  requireScope,
  requireTopAdmin,
  canAccessDevice,
};
