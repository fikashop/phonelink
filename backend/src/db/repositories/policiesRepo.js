'use strict';

const { getDb } = require('../database');

function formatPolicy(row) {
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

async function getByDevice(deviceId) {
  const row = await getDb().prepare('SELECT * FROM device_policies WHERE device_id = ?').get(deviceId);
  return formatPolicy(row);
}

// Batch variant for list endpoints: one IN query for all devices instead
// of one query per device. Returns Map<deviceId, policy | null>.
async function getPoliciesForDevices(deviceIds) {
  const result = new Map();
  const ids = [...new Set((deviceIds || []).filter(Boolean))];
  for (const id of ids) result.set(id, null);
  if (!ids.length) return result;
  const placeholders = ids.map(() => '?').join(', ');
  const rows = await getDb()
    .prepare(`SELECT * FROM device_policies WHERE device_id IN (${placeholders})`)
    .all(...ids);
  for (const row of rows) result.set(row.device_id, formatPolicy(row));
  return result;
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

module.exports = { getByDevice, getPoliciesForDevices, upsertPolicy };
