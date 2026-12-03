'use strict';

const { getDb } = require('../database');

function getByDevice(deviceId) {
  const row = getDb().prepare('SELECT * FROM device_policies WHERE device_id = ?').get(deviceId);
  if (!row) return null;
  return {
    deviceId: row.device_id,
    minLength: row.min_length ?? null,
    pinOnly: Boolean(row.pin_only),
    quality: row.quality || null,
    updatedByUserId: row.updated_by_user_id || null,
    updatedAt: row.updated_at,
  };
}

function upsertPolicy(deviceId, { minLength = null, pinOnly = false, quality = 'numeric', updatedByUserId = null }) {
  const now = Date.now();
  getDb()
    .prepare(
      `INSERT INTO device_policies (device_id, min_length, pin_only, quality, updated_by_user_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         min_length = excluded.min_length,
         pin_only = excluded.pin_only,
         quality = excluded.quality,
         updated_by_user_id = excluded.updated_by_user_id,
         updated_at = excluded.updated_at`,
    )
    .run(deviceId, minLength, pinOnly ? 1 : 0, quality, updatedByUserId, now);
  return getByDevice(deviceId);
}

module.exports = { getByDevice, upsertPolicy };
