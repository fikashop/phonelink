'use strict';

const crypto = require('crypto');
const env = require('../../config/env');
const { getDb } = require('../database');
const { hashToken, randomToken } = require('../../auth/jwt');

async function createPairingSession({ deviceId, deviceMeta = {} }) {
  const db = getDb();
  const id = crypto.randomUUID();
  const pairingToken = randomToken(24);
  const tokenHash = hashToken(pairingToken);
  const now = Date.now();
  const expiresAt = now + env.PAIRING_TTL_MS;
  const resolvedDeviceId = String(deviceId || crypto.randomUUID());

  await db.prepare(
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

async function findById(id) {
  return await getDb().prepare('SELECT * FROM pairing_sessions WHERE id = ?').get(id) || null;
}

async function findPendingByToken(pairingToken) {
  const db = getDb();
  const tokenHash = hashToken(pairingToken);
  const session = await db.prepare('SELECT * FROM pairing_sessions WHERE token_hash = ?').get(tokenHash);
  if (!session) return null;
  if (session.status === 'pending' && session.expires_at < Date.now()) {
    await db.prepare(`UPDATE pairing_sessions SET status = 'expired' WHERE id = ?`).run(session.id);
    return { ...session, status: 'expired' };
  }
  return session;
}

async function markClaimed({ sessionId, adminUserId, issuedDeviceToken }) {
  await getDb()
    .prepare(
      `UPDATE pairing_sessions
       SET status = 'claimed', claimed_by_user_id = ?, issued_device_token = ?
       WHERE id = ?`,
    )
    .run(adminUserId, issuedDeviceToken, sessionId);
  return await findById(sessionId);
}

async function consumeIssuedDeviceToken(sessionId) {
  const db = getDb();
  const row = await findById(sessionId);
  if (!row || !row.issued_device_token) return null;
  const token = row.issued_device_token;
  await db.prepare('UPDATE pairing_sessions SET issued_device_token = NULL WHERE id = ?').run(sessionId);
  return token;
}

/* ---------- Admin-generated QR invites (Client scans Admin QR) ---------- */

async function createAdminInvite({ adminUserId, alias = null, ttlMs = null }) {
  const db = getDb();
  const id = crypto.randomUUID();
  const inviteToken = randomToken(24);
  const tokenHash = hashToken(inviteToken);
  const now = Date.now();
  const expiresAt = now + (Number(ttlMs) > 0 ? Number(ttlMs) : env.PAIRING_TTL_MS);

  await db.prepare(
    `INSERT INTO admin_invites (
       id, token_hash, admin_user_id, alias, status, expires_at, created_at
     ) VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
  ).run(id, tokenHash, adminUserId, alias ? String(alias).trim() : null, expiresAt, now);

  return {
    inviteId: id,
    inviteToken,
    expiresAt,
  };
}

async function findAdminInviteById(id) {
  const db = getDb();
  const row = await db.prepare('SELECT * FROM admin_invites WHERE id = ?').get(id) || null;
  if (row && row.status === 'pending' && row.expires_at < Date.now()) {
    await db.prepare(`UPDATE admin_invites SET status = 'expired' WHERE id = ?`).run(row.id);
    return { ...row, status: 'expired' };
  }
  return row;
}

async function findPendingAdminInviteByToken(inviteToken) {
  const db = getDb();
  const tokenHash = hashToken(inviteToken);
  const row = await db.prepare('SELECT * FROM admin_invites WHERE token_hash = ?').get(tokenHash);
  if (!row) return null;
  if (row.status === 'pending' && row.expires_at < Date.now()) {
    await db.prepare(`UPDATE admin_invites SET status = 'expired' WHERE id = ?`).run(row.id);
    return { ...row, status: 'expired' };
  }
  return row;
}

async function markAdminInviteClaimed({ inviteId, deviceId }) {
  await getDb()
    .prepare(
      `UPDATE admin_invites
       SET status = 'claimed', claimed_device_id = ?
       WHERE id = ?`,
    )
    .run(deviceId, inviteId);
  return await findAdminInviteById(inviteId);
}

module.exports = {
  createPairingSession,
  findById,
  findPendingByToken,
  markClaimed,
  consumeIssuedDeviceToken,
  createAdminInvite,
  findAdminInviteById,
  findPendingAdminInviteByToken,
  markAdminInviteClaimed,
};
