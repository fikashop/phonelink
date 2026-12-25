'use strict';

const { getDb } = require('../database');

async function getByDevice(deviceId) {
  const row = await getDb().prepare('SELECT * FROM device_policies WHERE device_id = ?').get(deviceId);
  if (!row) return null;
  return {
    deviceId: row.device_id,
    minLength: row.min_length ?? null,
    pinOnly: Boolean(row.pin_only),
    quality: row.quality || null,
    passwordLocked: Boolean(row.password_locked),
    updatedByUserId: row.updated_by_user_id || null,
    updatedAt: row.updated_at,
  };
}

async function upsertPolicy(deviceId, { minLength = null, pinOnly = false, quality = 'numeric', passwordLocked = false, updatedByUserId = null }) {
  const now = Date.now();
  await getDb()
    .prepare(
      `INSERT INTO device_policies (device_id, min_length, pin_only, quality, password_locked, updated_by_user_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         min_length = excluded.min_length,
         pin_only = excluded.pin_only,
         quality = excluded.quality,
         password_locked = excluded.password_locked,
         updated_by_user_id = excluded.updated_by_user_id,
         updated_at = excluded.updated_at`,
    )
    .run(deviceId, minLength, pinOnly ? 1 : 0, quality, passwordLocked ? 1 : 0, updatedByUserId, now);
  return await getByDevice(deviceId);
}

module.exports = { getByDevice, upsertPolicy };
