'use strict';

const crypto = require('crypto');
const env = require('../../config/env');
const { getDb } = require('../database');
const { hashToken, randomToken } = require('../../auth/jwt');

function createPairingSession({ deviceId, deviceMeta = {} }) {
  const db = getDb();
  const id = crypto.randomUUID();
  const pairingToken = randomToken(24);
  const tokenHash = hashToken(pairingToken);
  const now = Date.now();
  const expiresAt = now + env.PAIRING_TTL_MS;
  const resolvedDeviceId = String(deviceId || crypto.randomUUID());

  db.prepare(
    `INSERT INTO pairing_sessions (
       id, token_hash, device_id, device_meta_json, status, expires_at, created_at
     ) VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
  ).run(id, tokenHash, resolvedDeviceId, JSON.stringify(deviceMeta), expiresAt, now);

  return {
    pairingId: id,
    pairingToken,
    deviceId: resolvedDeviceId,
    expiresAt,
  };
}

function findById(id) {
  return getDb().prepare('SELECT * FROM pairing_sessions WHERE id = ?').get(id) || null;
}

function findPendingByToken(pairingToken) {
  const db = getDb();
  const tokenHash = hashToken(pairingToken);
  const session = db.prepare('SELECT * FROM pairing_sessions WHERE token_hash = ?').get(tokenHash);
  if (!session) return null;
  if (session.status === 'pending' && session.expires_at < Date.now()) {
    db.prepare(`UPDATE pairing_sessions SET status = 'expired' WHERE id = ?`).run(session.id);
    return { ...session, status: 'expired' };
  }
  return session;
}

function markClaimed({ sessionId, adminUserId, issuedDeviceToken }) {
  getDb()
    .prepare(
      `UPDATE pairing_sessions
       SET status = 'claimed', claimed_by_user_id = ?, issued_device_token = ?
       WHERE id = ?`,
    )
    .run(adminUserId, issuedDeviceToken, sessionId);
  return findById(sessionId);
}

function consumeIssuedDeviceToken(sessionId) {
  const db = getDb();
  const row = findById(sessionId);
  if (!row || !row.issued_device_token) return null;
  const token = row.issued_device_token;
  db.prepare('UPDATE pairing_sessions SET issued_device_token = NULL WHERE id = ?').run(sessionId);
  return token;
}

module.exports = {
  createPairingSession,
  findById,
  findPendingByToken,
  markClaimed,
  consumeIssuedDeviceToken,
};
