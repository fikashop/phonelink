'use strict';

const crypto = require('crypto');
const { getDb } = require('../database');
const { hashToken } = require('../../auth/jwt');

const SCOPES = {
  READ: 'devices:read',
  COMMAND: 'devices:command',
};
const ALL_SCOPES = new Set(Object.values(SCOPES));

function parseScopes(row) {
  if (!row || !row.scopes_json) return [SCOPES.READ];
  try {
    const parsed = JSON.parse(row.scopes_json);
    if (!Array.isArray(parsed)) return [SCOPES.READ];
    const scopes = parsed.filter((s) => ALL_SCOPES.has(s));
    return scopes.length ? scopes : [SCOPES.READ];
  } catch {
    return [SCOPES.READ];
  }
}

function normalizeScopes(input) {
  // Accepts ['devices:read', ...], 'devices:command', or the UI shorthand
  // 'read' / 'command'. Returns null when any requested scope is unknown.
  let list = null;
  if (Array.isArray(input)) list = input;
  else if (typeof input === 'string' && input.trim()) list = [input.trim()];
  else return null;

  const scopes = [];
  for (const raw of list) {
    const s = String(raw || '').trim();
    const scope = s === 'read' ? SCOPES.READ : s === 'command' ? SCOPES.COMMAND : s;
    if (!ALL_SCOPES.has(scope)) return null;
    if (!scopes.includes(scope)) scopes.push(scope);
  }
  if (!scopes.length) return null;
  // Command scope always implies read (device list/get must work to find IDs).
  if (scopes.includes(SCOPES.COMMAND) && !scopes.includes(SCOPES.READ)) {
    scopes.unshift(SCOPES.READ);
  }
  return scopes;
}

function keyStatus(row, now = Date.now()) {
  if (row.revoked_at) return 'revoked';
  if (row.expires_at && row.expires_at <= now) return 'expired';
  return 'active';
}

// Public shape: never includes key_hash.
function formatApiKey(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: parseScopes(row),
    expiresAt: row.expires_at || null,
    lastUsedAt: row.last_used_at || null,
    revokedAt: row.revoked_at || null,
    createdAt: row.created_at,
    status: keyStatus(row),
    isActive: keyStatus(row) === 'active',
  };
}

async function createApiKey({ userId, name, scopes, expiresAt = null }) {
  const db = getDb();
  const now = Date.now();
  const cleanScopes = normalizeScopes(scopes) || [SCOPES.READ];

  // Generate until the public prefix is unused (12 hex chars; collisions are
  // astronomically unlikely but the UNIQUE constraint would otherwise throw).
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const prefix = crypto.randomBytes(6).toString('hex');
    const secret = crypto.randomBytes(32).toString('hex');
    const rawKey = `plk_${prefix}_${secret}`;
    const id = crypto.randomUUID();
    try {
      await db.prepare(
        `INSERT INTO api_keys (id, user_id, name, prefix, key_hash, scopes_json, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, userId, name, prefix, hashToken(rawKey), JSON.stringify(cleanScopes), expiresAt || null, now);
      const row = await findById(id);
      return { apiKey: formatApiKey(row), key: rawKey };
    } catch (err) {
      const uniqueViolation = String(err.message || '').includes('UNIQUE') || err.code === '23505';
      if (attempt === 7 || !uniqueViolation) throw err;
    }
  }
  throw new Error('could not generate a unique API key');
}

async function findById(id) {
  return await getDb().prepare('SELECT * FROM api_keys WHERE id = ?').get(id) || null;
}

async function findByPrefix(prefix) {
  return await getDb().prepare('SELECT * FROM api_keys WHERE prefix = ?').get(prefix) || null;
}

async function listForUser(userId) {
  const rows = await getDb()
    .prepare('SELECT * FROM api_keys WHERE user_id = ? ORDER BY created_at DESC, id DESC')
    .all(userId);
  return rows.map(formatApiKey);
}

async function revokeApiKey(id, userId) {
  const row = await findById(id);
  if (!row || row.user_id !== userId) return null;
  if (!row.revoked_at) {
    await getDb().prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ?').run(Date.now(), id);
  }
  return formatApiKey(await findById(id));
}

const LAST_USED_THROTTLE_MS = 60 * 1000;

async function touchLastUsed(id, now = Date.now()) {
  const row = await findById(id);
  if (!row) return;
  if (!row.last_used_at || now - row.last_used_at > LAST_USED_THROTTLE_MS) {
    await getDb().prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(now, id);
  }
}

module.exports = {
  SCOPES,
  ALL_SCOPES,
  parseScopes,
  normalizeScopes,
  formatApiKey,
  createApiKey,
  findById,
  findByPrefix,
  listForUser,
  revokeApiKey,
  touchLastUsed,
};
