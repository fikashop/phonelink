'use strict';

const { sendJson, parseJsonBody, requireJwt } = require('../auth/middleware');
const apiKeysRepo = require('../db/repositories/apiKeysRepo');

const DAY_MS = 24 * 60 * 60 * 1000;

function parseExpiresAt(body) {
  // Explicit timestamp wins (also lets tests create already-expired keys).
  if (typeof body.expiresAt === 'number' && Number.isFinite(body.expiresAt)) {
    return body.expiresAt;
  }
  if (body.expiresAt === null) return null;
  // undefined/null/0 = never expires; positive days = now + days;
  // negative days yields a past timestamp (expired on arrival).
  const days = body.expiresInDays;
  if (days === undefined || days === null || days === 0 || days === '') return null;
  const n = Number(days);
  if (!Number.isFinite(n) || n < -3650 || n > 3650) return undefined; // invalid
  return Date.now() + n * DAY_MS;
}

async function handleApiKeyRoutes(req, res, urlPath) {
  if (!urlPath.startsWith('/api/api-keys')) return false;

  // Key management is JWT-session only — an API key can never mint other keys.
  const user = await requireJwt(req, res);
  if (!user) return true;

  if (req.method === 'POST' && urlPath === '/api/api-keys') {
    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim();
    if (!name || name.length > 80) {
      sendJson(res, 400, { error: 'name is required (max 80 characters)' });
      return true;
    }
    const scopes = apiKeysRepo.normalizeScopes(
      body.scopes !== undefined ? body.scopes : body.scope !== undefined ? body.scope : [apiKeysRepo.SCOPES.READ],
    );
    if (!scopes) {
      sendJson(res, 400, {
        error: `invalid scopes — use ["${apiKeysRepo.SCOPES.READ}"] and/or ["${apiKeysRepo.SCOPES.COMMAND}"]`,
      });
      return true;
    }
    const expiresAt = parseExpiresAt(body);
    if (expiresAt === undefined) {
      sendJson(res, 400, { error: 'expiresInDays must be a number of days, or 0/null for no expiry' });
      return true;
    }
    const { apiKey, key } = await apiKeysRepo.createApiKey({ userId: user.id, name, scopes, expiresAt });
    // `key` is the plaintext secret and is returned exactly once, here.
    sendJson(res, 201, { apiKey, key });
    return true;
  }

  if (req.method === 'GET' && urlPath === '/api/api-keys') {
    sendJson(res, 200, { apiKeys: await apiKeysRepo.listForUser(user.id) });
    return true;
  }

  const keyMatch = urlPath.match(/^\/api\/api-keys\/([^/]+)$/);
  if (req.method === 'DELETE' && keyMatch) {
    const apiKey = await apiKeysRepo.revokeApiKey(decodeURIComponent(keyMatch[1]), user.id);
    if (!apiKey) {
      sendJson(res, 404, { error: 'api key not found' });
      return true;
    }
    sendJson(res, 200, { ok: true, apiKey });
    return true;
  }

  sendJson(res, 404, { error: 'unknown api key endpoint' });
  return true;
}

module.exports = { handleApiKeyRoutes };
