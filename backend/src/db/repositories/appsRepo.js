'use strict';

const crypto = require('crypto');
const { getDb } = require('../database');

function formatApp(row) {
  if (!row) return null;
  return {
    id: row.id,
    packageName: row.package_name,
    name: row.name,
    ownerUserId: row.owner_user_id || null,
    ownerEmail: row.owner_email || null,
    visibility: row.visibility || 'owner',
    sharedUserIds: row.shared_user_ids ? String(row.shared_user_ids).split(',').filter(Boolean) : [],
    createdBy: row.created_by || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function formatVersion(row) {
  if (!row) return null;
  return {
    id: row.id,
    appId: row.app_id,
    versionCode: row.version_code,
    versionName: row.version_name,
    minSdk: row.min_sdk ?? null,
    sha256: row.sha256,
    signerSha256: row.signer_sha256 || null,
    sizeBytes: row.size_bytes,
    releaseNotes: row.release_notes || '',
    uploadedBy: row.uploaded_by || null,
    uploadedByEmail: row.uploaded_by_email || null,
    createdAt: row.created_at,
  };
}

const VERSION_SELECT = `
  SELECT v.*, u.email AS uploaded_by_email
  FROM app_versions v
  LEFT JOIN users u ON u.id = v.uploaded_by
`;

const APP_SELECT = `
  SELECT a.*, u.email AS owner_email, GROUP_CONCAT(s.user_id) AS shared_user_ids
  FROM apps a
  LEFT JOIN users u ON u.id = a.owner_user_id
  LEFT JOIN app_shares s ON s.app_id = a.id
`;

async function findAppById(id) {
  return await getDb().prepare(`${APP_SELECT} WHERE a.id = ? GROUP BY a.id, u.email`).get(id) || null;
}

async function listSharedUserIds(appId) {
  const rows = await getDb().prepare('SELECT user_id FROM app_shares WHERE app_id = ?').all(appId);
  return rows.map((r) => r.user_id);
}

async function setAppShares(appId, userIds) {
  const db = getDb();
  await db.prepare('DELETE FROM app_shares WHERE app_id = ?').run(appId);
  const insert = await db.prepare('INSERT OR IGNORE INTO app_shares (app_id, user_id) VALUES (?, ?)');
  for (const userId of [...new Set(userIds || [])]) {
    if (userId) await insert.run(appId, userId);
  }
}

async function canUserSeeApp(user, app) {
  if (!user || !app) return false;
  if (user.role === 'top_admin') return true;
  if (app.owner_user_id === user.id) return true;
  if ((app.visibility || 'owner') === 'platform') return true;
  const share = await getDb().prepare('SELECT 1 AS found FROM app_shares WHERE app_id = ? AND user_id = ?')
    .get(app.id, user.id);
  return Boolean(share);
}

async function findAppByPackageForOwner(packageName, ownerUserId) {
  return await getDb().prepare('SELECT * FROM apps WHERE package_name = ? AND owner_user_id = ?')
    .get(packageName, ownerUserId) || null;
}

async function upsertApp({ packageName, name, userId, visibility = 'owner', sharedUserIds = [] }) {
  const now = Date.now();
  const id = crypto.randomUUID();
  const row = await getDb().prepare(`
    INSERT INTO apps (id, package_name, name, owner_user_id, visibility, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner_user_id, package_name) DO UPDATE SET
      name = excluded.name,
      visibility = excluded.visibility,
      updated_at = excluded.updated_at
    RETURNING *
  `).get(id, packageName, name, userId, visibility, userId || null, now, now);
  await setAppShares(row.id, visibility === 'shared' ? sharedUserIds : []);
  return await findAppById(row.id);
}

async function findVersionByAppAndCode(appId, versionCode) {
  return await getDb().prepare(`${VERSION_SELECT} WHERE v.app_id = ? AND v.version_code = ?`)
    .get(appId, versionCode) || null;
}

async function findVersionById(id) {
  const row = await getDb().prepare(`${VERSION_SELECT} WHERE v.id = ?`).get(id) || null;
  return row ? formatVersion(row) : null;
}

async function createVersion({
  appId, versionCode, versionName, minSdk, fileName, sha256, signerSha256,
  sizeBytes, releaseNotes, uploadedBy,
}) {
  const id = crypto.randomUUID();
  await getDb().prepare(`
    INSERT INTO app_versions (
      id, app_id, version_code, version_name, min_sdk, file_name, sha256,
      signer_sha256, size_bytes, release_notes, uploaded_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, appId, versionCode, versionName || '', minSdk ?? null, fileName, sha256,
    signerSha256 || null, sizeBytes, releaseNotes || '', uploadedBy || null, Date.now(),
  );
  return await findVersionById(id);
}

async function listVersions(appId) {
  const rows = await getDb().prepare(`${VERSION_SELECT} WHERE v.app_id = ? ORDER BY v.version_code DESC`)
    .all(appId);
  return rows.map(formatVersion);
}

async function listAppsWithLatest(user) {
  const apps = user && user.role !== 'top_admin'
    ? await getDb().prepare(`
        ${APP_SELECT}
        WHERE a.owner_user_id = ? OR a.visibility = 'platform'
           OR a.id IN (SELECT app_id FROM app_shares WHERE user_id = ?)
        GROUP BY a.id, u.email
        ORDER BY a.name ASC, a.package_name ASC
      `).all(user.id, user.id)
    : await getDb().prepare(`${APP_SELECT} GROUP BY a.id, u.email ORDER BY a.name ASC, a.package_name ASC`).all();
  if (!apps.length) return [];
  // Batch latest-version + counts (window function / GROUP BY) instead of
  // two queries per app.
  const appIds = apps.map((r) => r.id);
  const placeholders = appIds.map(() => '?').join(', ');
  const latestRows = await getDb().prepare(`
      SELECT * FROM (
        SELECT v.*, u.email AS uploaded_by_email,
               ROW_NUMBER() OVER (PARTITION BY v.app_id ORDER BY v.version_code DESC) AS rn
        FROM app_versions v
        LEFT JOIN users u ON u.id = v.uploaded_by
        WHERE v.app_id IN (${placeholders})
      ) AS ranked WHERE rn = 1
    `).all(...appIds);
  const countRows = await getDb().prepare(
    `SELECT app_id, COUNT(*) AS n FROM app_versions WHERE app_id IN (${placeholders}) GROUP BY app_id`,
  ).all(...appIds);
  const latestByApp = new Map(latestRows.map((r) => [r.app_id, r]));
  const countByApp = new Map(countRows.map((r) => [r.app_id, Number(r.n || 0)]));
  return apps.map((row) => {
    const latest = latestByApp.get(row.id);
    return {
      ...formatApp(row),
      latestVersion: latest ? formatVersion(latest) : null,
      versionCount: countByApp.get(row.id) || 0,
    };
  });
}

async function listVersionShas() {
  const rows = await getDb().prepare('SELECT sha256 FROM app_versions').all();
  return new Set(rows.map((r) => r.sha256));
}

module.exports = {
  formatApp,
  formatVersion,
  findAppById,
  findAppByPackageForOwner,
  listSharedUserIds,
  canUserSeeApp,
  upsertApp,
  findVersionByAppAndCode,
  findVersionById,
  createVersion,
  listVersions,
  listAppsWithLatest,
  listVersionShas,
};
