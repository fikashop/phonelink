'use strict';

const env = require('../../config/env');
const { getDb } = require('../database');

function buildMaps(lat, lon) {
  const delta = 0.004;
  const bbox = [lon - delta, lat - delta, lon + delta, lat + delta].map((n) => n.toFixed(5)).join('%2C');
  return {
    open: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`,
    embed: `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${lat}%2C${lon}`,
  };
}

function formatLocation(row) {
  return {
    id: row.id,
    deviceId: row.device_id,
    latitude: row.latitude,
    longitude: row.longitude,
    accuracy: row.accuracy ?? null,
    altitude: row.altitude ?? null,
    speed: row.speed ?? null,
    heading: row.heading ?? null,
    source: row.source || 'live',
    maps: {
      open: row.maps_open,
      embed: row.maps_embed,
    },
    recordedAt: row.recorded_at,
  };
}

async function recordLocation(deviceId, loc) {
  if (!loc || typeof loc.latitude !== 'number' || typeof loc.longitude !== 'number') {
    return null;
  }
  const db = getDb();
  const maps = loc.maps && loc.maps.open ? loc.maps : buildMaps(loc.latitude, loc.longitude);
  const recordedAt = Number(loc.capturedAt || loc.timestamp || loc.recordedAt) || Date.now();

  const res = await db
    .prepare(
      `INSERT INTO device_locations (
         device_id, latitude, longitude, accuracy, altitude, speed, heading, source, maps_open, maps_embed, recorded_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      deviceId,
      loc.latitude,
      loc.longitude,
      loc.accuracy ?? null,
      loc.altitude ?? null,
      loc.speed ?? null,
      loc.heading ?? null,
      loc.source || 'live',
      maps.open,
      maps.embed,
      recordedAt,
    );

  // Prune older entries beyond retention cap while preserving latest N (always >= 5).
  const keep = Math.max(5, env.MAX_LOCATIONS_RETAINED);
  await db.prepare(
    `DELETE FROM device_locations
     WHERE device_id = ?
       AND id NOT IN (
         SELECT id FROM device_locations
         WHERE device_id = ?
         ORDER BY recorded_at DESC, id DESC
         LIMIT ?
       )`,
  ).run(deviceId, deviceId, keep);

  const row = await db.prepare('SELECT * FROM device_locations WHERE id = ?').get(res.lastInsertRowid);
  return row ? formatLocation(row) : null;
}

async function getLatestLocations(deviceId, limit = 5) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 5));
  const rows = await getDb()
    .prepare(
      `SELECT * FROM device_locations
       WHERE device_id = ?
       ORDER BY recorded_at DESC, id DESC
       LIMIT ?`,
    )
    .all(deviceId, safeLimit);
  return rows.map(formatLocation);
}

module.exports = {
  recordLocation,
  getLatestLocations,
};
