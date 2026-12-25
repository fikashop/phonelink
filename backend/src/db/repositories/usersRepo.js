'use strict';

const crypto = require('crypto');
const { getDb } = require('../database');

function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

function findById(id) {
  return getDb().prepare('SELECT * FROM users WHERE id = ?').get(id) || null;
}

function findByEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  return getDb().prepare('SELECT * FROM users WHERE email = ?').get(normalized) || null;
}

function createUser({ email, name, passwordHash, role = 'admin' }) {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = Date.now();
  const normalizedEmail = String(email).trim().toLowerCase();
  db.prepare(
    `INSERT INTO users (id, email, name, password_hash, role, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`,
  ).run(id, normalizedEmail, String(name || normalizedEmail.split('@')[0]).trim(), passwordHash, role, now);
  return findById(id);
}

function updateLastLogin(id) {
  getDb().prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), id);
}

function updatePassword(id, passwordHash) {
  getDb().prepare('UPDATE users SET password_hash = ?, tokens_valid_after = ? WHERE id = ?')
    .run(passwordHash, Date.now(), id);
}

function setActive(id, isActive) {
  getDb().prepare('UPDATE users SET is_active = ? WHERE id = ?').run(isActive ? 1 : 0, id);
  return findById(id);
}

function promoteToTopAdmin(id, passwordHash) {
  const db = getDb();
  if (passwordHash) {
    db.prepare(`UPDATE users SET role = 'top_admin', is_active = 1, password_hash = ?, tokens_valid_after = ? WHERE id = ?`).run(
      passwordHash,
      Date.now(),
      id,
    );
  } else {
    db.prepare(`UPDATE users SET role = 'top_admin', is_active = 1 WHERE id = ?`).run(id);
  }
  return findById(id);
}

function listAllWithDeviceCounts() {
  return getDb()
    .prepare(
      `SELECT u.*,
              COUNT(d.id) AS device_count,
              COALESCE(SUM(CASE WHEN d.is_online = 1 THEN 1 ELSE 0 END), 0) AS online_count
       FROM users u
       LEFT JOIN devices d ON d.admin_id = u.id
       GROUP BY u.id
       ORDER BY CASE WHEN u.role = 'top_admin' THEN 0 ELSE 1 END, u.created_at ASC`,
    )
    .all()
    .map((row) => ({
      ...sanitizeUser(row),
      deviceCount: Number(row.device_count || 0),
      onlineCount: Number(row.online_count || 0),
    }));
}

module.exports = {
  sanitizeUser,
  findById,
  findByEmail,
  createUser,
  updateLastLogin,
  updatePassword,
  setActive,
  promoteToTopAdmin,
  listAllWithDeviceCounts,
};
