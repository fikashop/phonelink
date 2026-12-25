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

function findAppById(id) {
  return getDb().prepare(`${APP_SELECT} WHERE a.id = ? GROUP BY a.id`).get(id) || null;
}

function listSharedUserIds(appId) {
  return getDb().prepare('SELECT user_id FROM app_shares WHERE app_id = ?').all(appId)
    .map((r) => r.user_id);
}

function setAppShares(appId, userIds) {
  const db = getDb();
  db.prepare('DELETE FROM app_shares WHERE app_id = ?').run(appId);
  const insert = db.prepare('INSERT OR IGNORE INTO app_shares (app_id, user_id) VALUES (?, ?)');
  for (const userId of [...new Set(userIds || [])]) {
    if (userId) insert.run(appId, userId);
  }
}

function canUserSeeApp(user, app) {
  if (!user || !app) return false;
  if (user.role === 'top_admin') return true;
  if (app.owner_user_id === user.id) return true;
  if ((app.visibility || 'owner') === 'platform') return true;
  const share = getDb().prepare('SELECT 1 AS found FROM app_shares WHERE app_id = ? AND user_id = ?')
    .get(app.id, user.id);
  return Boolean(share);
}

function findAppByPackageForOwner(packageName, ownerUserId) {
  return getDb().prepare('SELECT * FROM apps WHERE package_name = ? AND owner_user_id = ?')
    .get(packageName, ownerUserId) || null;
}

function upsertApp({ packageName, name, userId, visibility = 'owner', sharedUserIds = [] }) {
  const now = Date.now();
  const id = crypto.randomUUID();
  const row = getDb().prepare(`
    INSERT INTO apps (id, package_name, name, owner_user_id, visibility, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner_user_id, package_name) DO UPDATE SET
      name = excluded.name,
      visibility = excluded.visibility,
      updated_at = excluded.updated_at
    RETURNING *
  `).get(id, packageName, name, userId, visibility, userId || null, now, now);
  setAppShares(row.id, visibility === 'shared' ? sharedUserIds : []);
  return findAppById(row.id);
}

function findVersionByAppAndCode(appId, versionCode) {
  return getDb().prepare(`${VERSION_SELECT} WHERE v.app_id = ? AND v.version_code = ?`)
    .get(appId, versionCode) || null;
}

function findVersionById(id) {
  const row = getDb().prepare(`${VERSION_SELECT} WHERE v.id = ?`).get(id) || null;
  return row ? formatVersion(row) : null;
}

function createVersion({
  appId, versionCode, versionName, minSdk, fileName, sha256, signerSha256,
  sizeBytes, releaseNotes, uploadedBy,
}) {
  const id = crypto.randomUUID();
  getDb().prepare(`
    INSERT INTO app_versions (
      id, app_id, version_code, version_name, min_sdk, file_name, sha256,
      signer_sha256, size_bytes, release_notes, uploaded_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, appId, versionCode, versionName || '', minSdk ?? null, fileName, sha256,
    signerSha256 || null, sizeBytes, releaseNotes || '', uploadedBy || null, Date.now(),
  );
  return findVersionById(id);
}

function listVersions(appId) {
  return getDb().prepare(`${VERSION_SELECT} WHERE v.app_id = ? ORDER BY v.version_code DESC`)
    .all(appId).map(formatVersion);
}

function listAppsWithLatest(user) {
  const apps = user && user.role !== 'top_admin'
    ? getDb().prepare(`
        ${APP_SELECT}
        WHERE a.owner_user_id = ? OR a.visibility = 'platform'
           OR a.id IN (SELECT app_id FROM app_shares WHERE user_id = ?)
        GROUP BY a.id
        ORDER BY a.name ASC, a.package_name ASC
      `).all(user.id, user.id)
    : getDb().prepare(`${APP_SELECT} GROUP BY a.id ORDER BY a.name ASC, a.package_name ASC`).all();
  return apps.map((row) => {
    const latest = getDb().prepare(`${VERSION_SELECT} WHERE v.app_id = ? ORDER BY v.version_code DESC LIMIT 1`)
      .get(row.id);
    const countRow = getDb().prepare('SELECT COUNT(*) AS n FROM app_versions WHERE app_id = ?').get(row.id);
    return {
      ...formatApp(row),
      latestVersion: latest ? formatVersion(latest) : null,
      versionCount: Number(countRow?.n || 0),
    };
  });
}

function listVersionShas() {
  return new Set(
    getDb().prepare('SELECT sha256 FROM app_versions').all().map((r) => r.sha256),
  );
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
