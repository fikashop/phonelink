'use strict';

const { getDb } = require('../database');

function sanitizeApps(apps) {
  return (Array.isArray(apps) ? apps : [])
    .slice(0, 1000)
    .map((a) => ({
      packageName: String(a?.packageName || '').slice(0, 255),
      label: String(a?.label || '').slice(0, 200),
      versionName: String(a?.versionName || '').slice(0, 100),
      versionCode: Number(a?.versionCode) || 0,
      system: Boolean(a?.system),
      enabled: a?.enabled === false ? false : true,
      firstInstallTime: Number(a?.firstInstallTime) || 0,
      lastUpdateTime: Number(a?.lastUpdateTime) || 0,
    }))
    .filter((a) => a.packageName);
}

async function upsertInventory(deviceId, apps) {
  const clean = sanitizeApps(apps);
  const now = Date.now();
  await getDb().prepare(`
    INSERT INTO device_app_inventory (device_id, apps_json, reported_at)
    VALUES (?, ?, ?)
    ON CONFLICT(device_id) DO UPDATE SET
      apps_json = excluded.apps_json,
      reported_at = excluded.reported_at
  `).run(deviceId, JSON.stringify(clean), now);
  return clean;
}

async function getInventory(deviceId) {
  const row = await getDb().prepare('SELECT * FROM device_app_inventory WHERE device_id = ?').get(deviceId);
  if (!row) return null;
  let apps = [];
  try {
    const parsed = JSON.parse(row.apps_json);
    if (Array.isArray(parsed)) apps = parsed;
  } catch {
    apps = [];
  }
  return { apps, reportedAt: row.reported_at };
}

module.exports = { sanitizeApps, upsertInventory, getInventory };
