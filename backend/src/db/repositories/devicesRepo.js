'use strict';

const { getDb } = require('../database');

function parseJson(str, fallback = null) {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function formatDevice(row) {
  if (!row) return null;
  return {
    id: row.id,
    adminId: row.admin_id,
    adminEmail: row.admin_email || undefined,
    adminName: row.admin_name || undefined,
    alias: row.alias || null,
    name: row.name || null,
    model: row.model || null,
    brand: row.brand || null,
    os: row.os || null,
    osVersion: row.os_version || null,
    sdk: row.sdk ?? null,
    grants: parseJson(row.grants_json, {}),
    battery: parseJson(row.battery_json, null),
    network: parseJson(row.network_json, null),
    system: parseJson(row.system_json, null),
    ip: row.ip || null,
    isOnline: Boolean(row.is_online),
    lastSeenAt: row.last_seen_at || null,
    pairedAt: row.paired_at,
  };
}

async function findById(id) {
  const row = await getDb()
    .prepare(
      `SELECT d.*, u.email AS admin_email, u.name AS admin_name
       FROM devices d
       LEFT JOIN users u ON u.id = d.admin_id
       WHERE d.id = ?`,
    )
    .get(id);
  return row || null;
}

async function findByTokenHash(tokenHash) {
  return await getDb().prepare('SELECT * FROM devices WHERE token_hash = ?').get(tokenHash) || null;
}

async function listForUser(user) {
  const db = getDb();
  const baseQuery = `
    SELECT d.*, u.email AS admin_email, u.name AS admin_name
    FROM devices d
    LEFT JOIN users u ON u.id = d.admin_id
  `;
  const rows =
    user.role === 'top_admin'
      ? await db.prepare(`${baseQuery} ORDER BY d.is_online DESC, d.last_seen_at DESC, d.paired_at DESC`).all()
      : await db
          .prepare(
            `${baseQuery} WHERE d.admin_id = ? ORDER BY d.is_online DESC, d.last_seen_at DESC, d.paired_at DESC`,
          )
          .all(user.id);
  return rows.map(formatDevice);
}

async function upsertPairedDevice({ id, adminId, alias, meta = {}, tokenHash }) {
  const db = getDb();
  const now = Date.now();
  const existing = await findById(id);
  if (existing) {
    await db.prepare(
      `UPDATE devices
       SET admin_id = ?,
           alias = COALESCE(?, alias),
           name = COALESCE(?, name),
           model = COALESCE(?, model),
           brand = COALESCE(?, brand),
           os = COALESCE(?, os),
           os_version = COALESCE(?, os_version),
           sdk = COALESCE(?, sdk),
           token_hash = ?,
           paired_at = ?
       WHERE id = ?`,
    ).run(
      adminId,
      alias || null,
      meta.name || null,
      meta.model || null,
      meta.brand || null,
      meta.os || null,
      meta.osVersion || null,
      meta.sdk ?? null,
      tokenHash,
      now,
      id,
    );
  } else {
    await db.prepare(
      `INSERT INTO devices (
         id, admin_id, alias, name, model, brand, os, os_version, sdk, token_hash, paired_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      adminId,
      alias || meta.model || meta.name || 'Client Phone',
      meta.name || null,
      meta.model || null,
      meta.brand || null,
      meta.os || 'android',
      meta.osVersion || null,
      meta.sdk ?? null,
      tokenHash,
      now,
    );
  }
  return await findById(id);
}

async function updateHello(id, { device = {}, ip = null, battery = null, grants = null, network = null }) {
  const db = getDb();
  const now = Date.now();
  await db.prepare(
    `UPDATE devices
     SET name = COALESCE(?, name),
         model = COALESCE(?, model),
         brand = COALESCE(?, brand),
         os = COALESCE(?, os),
         os_version = COALESCE(?, os_version),
         sdk = COALESCE(?, sdk),
         ip = COALESCE(?, ip),
         battery_json = COALESCE(?, battery_json),
         grants_json = COALESCE(?, grants_json),
         network_json = COALESCE(?, network_json),
         is_online = 1,
         last_seen_at = ?
     WHERE id = ?`,
  ).run(
    device.name || null,
    device.model || null,
    device.brand || null,
    device.os || null,
    device.osVersion || null,
    device.sdk ?? null,
    ip || null,
    battery ? JSON.stringify(battery) : null,
    grants ? JSON.stringify(grants) : null,
    network ? JSON.stringify(network) : null,
    now,
    id,
  );
  return await findById(id);
}

async function updateStatus(id, { ip = null, battery = null, grants = null, network = null }) {
  const now = Date.now();
  await getDb()
    .prepare(
      `UPDATE devices
       SET ip = COALESCE(?, ip),
           battery_json = COALESCE(?, battery_json),
           grants_json = COALESCE(?, grants_json),
           network_json = COALESCE(?, network_json),
           is_online = 1,
           last_seen_at = ?
       WHERE id = ?`,
    )
    .run(
      ip || null,
      battery ? JSON.stringify(battery) : null,
      grants ? JSON.stringify(grants) : null,
      network ? JSON.stringify(network) : null,
      now,
      id,
    );
  return await findById(id);
}

async function updateSystem(id, system) {
  await getDb()
    .prepare('UPDATE devices SET system_json = ?, last_seen_at = ? WHERE id = ?')
    .run(JSON.stringify(system), Date.now(), id);
}

async function setOnline(id, isOnline) {
  await getDb()
    .prepare('UPDATE devices SET is_online = ?, last_seen_at = ? WHERE id = ?')
    .run(isOnline ? 1 : 0, Date.now(), id);
}

async function updateDeviceAdmin(id, { alias, adminId }) {
  const db = getDb();
  if (alias !== undefined && adminId !== undefined) {
    await db.prepare('UPDATE devices SET alias = ?, admin_id = ? WHERE id = ?').run(alias, adminId, id);
  } else if (alias !== undefined) {
    await db.prepare('UPDATE devices SET alias = ? WHERE id = ?').run(alias, id);
  } else if (adminId !== undefined) {
    await db.prepare('UPDATE devices SET admin_id = ? WHERE id = ?').run(adminId, id);
  }
  return await findById(id);
}

async function removeDevice(id) {
  const info = await getDb().prepare('DELETE FROM devices WHERE id = ?').run(id);
  return info.changes > 0;
}

module.exports = {
  formatDevice,
  findById,
  findByTokenHash,
  listForUser,
  upsertPairedDevice,
  updateHello,
  updateStatus,
  updateSystem,
  setOnline,
  updateDeviceAdmin,
  removeDevice,
};
