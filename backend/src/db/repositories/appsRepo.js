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

function findAppById(id) {
  return getDb().prepare(`
    SELECT a.*, u.email AS owner_email
    FROM apps a LEFT JOIN users u ON u.id = a.owner_user_id
    WHERE a.id = ?
  `).get(id) || null;
}

function findAppByPackageForOwner(packageName, ownerUserId) {
  return getDb().prepare('SELECT * FROM apps WHERE package_name = ? AND owner_user_id = ?')
    .get(packageName, ownerUserId) || null;
}

function upsertApp({ packageName, name, userId }) {
  const now = Date.now();
  const id = crypto.randomUUID();
  const row = getDb().prepare(`
    INSERT INTO apps (id, package_name, name, owner_user_id, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner_user_id, package_name) DO UPDATE SET
      name = excluded.name,
      updated_at = excluded.updated_at
    RETURNING *
  `).get(id, packageName, name, userId, userId || null, now, now);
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
  const select = `
    SELECT a.*, u.email AS owner_email
    FROM apps a LEFT JOIN users u ON u.id = a.owner_user_id
  `;
  const apps = user && user.role !== 'top_admin'
    ? getDb().prepare(`${select} WHERE a.owner_user_id = ? ORDER BY a.name ASC, a.package_name ASC`).all(user.id)
    : getDb().prepare(`${select} ORDER BY a.name ASC, a.package_name ASC`).all();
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
  upsertApp,
  findVersionByAppAndCode,
  findVersionById,
  createVersion,
  listVersions,
  listAppsWithLatest,
  listVersionShas,
};
