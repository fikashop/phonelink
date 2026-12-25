'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { sendJson, requireJwt, resolveUserFromToken, extractBearer, canAccessDevice } = require('../auth/middleware');
const { hashToken, verifyJwt } = require('../auth/jwt');
const env = require('../config/env');
const appsRepo = require('../db/repositories/appsRepo');
const deviceAppsRepo = require('../db/repositories/deviceAppsRepo');
const devicesRepo = require('../db/repositories/devicesRepo');
const usersRepo = require('../db/repositories/usersRepo');
const apkService = require('../services/apkService');

const PACKAGE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function cleanup(filePath) {
  try { fs.unlinkSync(filePath); } catch { /* already gone */ }
}

function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

function apkDirBytes() {
  let total = 0;
  try {
    for (const name of fs.readdirSync(path.join(env.APK_DIR, 'apps'))) {
      try { total += fs.statSync(path.join(env.APK_DIR, 'apps', name)).size; } catch { /* ignore */ }
    }
  } catch { /* no apps dir yet */ }
  return total;
}

async function receiveToTempFile(req, tmpPath, maxBytes = env.MAX_APK_BYTES) {
  const hash = crypto.createHash('sha256');
  let size = 0;
  const ws = fs.createWriteStream(tmpPath);
  await new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        fail(httpError(413, `APK exceeds the ${maxBytes} byte upload limit`));
        req.destroy();
        return;
      }
      hash.update(chunk);
      if (!ws.write(chunk)) req.pause();
    });
    ws.on('drain', () => req.resume());
    req.on('end', () => {
      if (settled) return;
      settled = true;
      ws.end(() => resolve());
    });
    req.on('error', fail);
    ws.on('error', fail);
  });
  return { sha256: hash.digest('hex'), size };
}

function hasZipMagic(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(4);
    fs.readSync(fd, buf, 0, 4, 0);
    return buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
  } finally {
    fs.closeSync(fd);
  }
}

async function handleUpload(req, res, user) {
  const q = new URL(req.url, 'http://localhost').searchParams;
  const manual = {
    packageName: (q.get('packageName') || '').trim().slice(0, 255),
    versionName: (q.get('versionName') || '').trim().slice(0, 100),
    versionCode: Number(q.get('versionCode')) || 0,
    minSdk: Number(q.get('minSdk')) || null,
    name: (q.get('name') || '').trim().slice(0, 200),
    releaseNotes: (q.get('releaseNotes') || '').trim().slice(0, 4000),
  };

  env.ensureDir(env.APK_DIR);
  const usedBytes = apkDirBytes();
  const quota = env.APK_DIR_MAX_BYTES;
  const declared = Number(req.headers['content-length']) || 0;
  if (quota > 0 && declared > 0 && usedBytes + declared > quota) {
    sendJson(res, 413, { error: 'APK storage quota exceeded on this server — free space or raise PHONELINK_APK_DIR_MAX_BYTES' });
    return;
  }
  const effectiveLimit = quota > 0
    ? Math.min(env.MAX_APK_BYTES, Math.max(0, quota - usedBytes))
    : env.MAX_APK_BYTES;
  const tmpPath = path.join(env.APK_DIR, `.upload-${crypto.randomUUID()}.tmp`);
  let received;
  try {
    received = await receiveToTempFile(req, tmpPath, effectiveLimit);
  } catch (err) {
    wsCleanup(tmpPath);
    throw err;
  }

  try {
    if (received.size === 0) throw httpError(400, 'Uploaded file is empty');
    if (!hasZipMagic(tmpPath)) throw httpError(400, 'Uploaded file is not an APK (zip) archive');

    const badging = apkService.readApkBadging(tmpPath);
    const packageName = badging.packageName || manual.packageName;
    if (!packageName || !PACKAGE_RE.test(packageName)) {
      throw httpError(400, 'Could not read a package name from the APK — provide packageName in the upload form');
    }
    const versionCode = badging.versionCode || manual.versionCode;
    if (!Number.isInteger(versionCode) || versionCode <= 0) {
      throw httpError(400, 'Could not read a version code from the APK — provide versionCode in the upload form');
    }
    const versionName = badging.versionName || manual.versionName || String(versionCode);
    const minSdk = badging.minSdk || manual.minSdk || null;
    if (minSdk !== null && (!Number.isInteger(minSdk) || minSdk < 1 || minSdk > 100)) {
      throw httpError(400, 'minSdk must be a whole number between 1 and 100');
    }

    const existingApp = await appsRepo.findAppByPackageForOwner(packageName, user.id);
    if (existingApp && await appsRepo.findVersionByAppAndCode(existingApp.id, versionCode)) {
      throw httpError(409, `Version ${versionName} (${versionCode}) of ${packageName} already exists — uploaded versions are immutable, upload a higher versionCode`);
    }

    const signerSha256 = apkService.signerDigestFor(tmpPath);
    const appName = manual.name || badging.label || packageName.split('.').pop() || packageName;
    const visibility = ['owner', 'platform', 'shared'].includes(q.get('visibility') || '')
      ? q.get('visibility') : 'owner';
    let sharedUserIds = [];
    if (visibility === 'shared') {
      sharedUserIds = (q.get('userIds') || '').split(',').map((s) => s.trim()).filter(Boolean);
      if (!sharedUserIds.length || sharedUserIds.length > 100) {
        throw httpError(400, 'Select between 1 and 100 administrators to share this app with');
      }
      for (const targetId of sharedUserIds) {
        if (!await usersRepo.findById(targetId)) {
          throw httpError(400, `Unknown administrator: ${targetId}`);
        }
      }
    }
    const app = await appsRepo.upsertApp({ packageName, name: appName, userId: user.id, visibility, sharedUserIds });

    const blobDir = path.join(env.APK_DIR, 'apps');
    env.ensureDir(blobDir);
    const fileName = `${received.sha256}.apk`;
    const blobPath = path.join(blobDir, fileName);
    if (fs.existsSync(blobPath)) {
      cleanup(tmpPath);
    } else {
      fs.renameSync(tmpPath, blobPath);
    }

    const version = await appsRepo.createVersion({
      appId: app.id,
      versionCode,
      versionName,
      minSdk,
      fileName,
      sha256: received.sha256,
      signerSha256,
      sizeBytes: received.size,
      releaseNotes: manual.releaseNotes,
      uploadedBy: user.id,
    });

    sendJson(res, 201, { app: appsRepo.formatApp(app), version });
  } catch (err) {
    cleanup(tmpPath);
    throw err;
  }
}

function wsCleanup(filePath) {
  cleanup(filePath);
}

async function authorizeDownload(req, app) {
  const token = extractBearer(req);
  if (!token || !app) return false;
  const jwtUser = await resolveUserFromToken(token);
  if (jwtUser) {
    return await appsRepo.canUserSeeApp(jwtUser, app);
  }
  const device = await devicesRepo.findByTokenHash(hashToken(token));
  if (!device) return false;
  if (device.admin_id === app.owner_user_id) return true;
  if ((app.visibility || 'owner') === 'platform') return true;
  if ((await appsRepo.listSharedUserIds(app.id)).includes(device.admin_id)) return true;
  // Top-Admin-owned apps (e.g. the PhoneLink client) stay downloadable by
  // paired devices; scoped deployment tokens remain the primary path.
  const owner = await usersRepo.findById(app.owner_user_id);
  return Boolean(owner && owner.role === 'top_admin');
}

async function authorizeScopedDownload(req, versionId) {
  const token = new URL(req.url, 'http://localhost').searchParams.get('token') || '';
  if (!token) return false;
  const claims = verifyJwt(token);
  if (!claims || claims.scope !== 'app_download' || claims.versionId !== versionId) return false;
  return Boolean(await devicesRepo.findById(claims.sub));
}

function streamVersion(req, res, version) {
  const filePath = path.join(env.APK_DIR, 'apps', `${version.sha256}.apk`);
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    sendJson(res, 404, { error: 'APK file is missing on the server' });
    return;
  }

  const safeName = `${version.sha256}.apk`;
  const headers = {
    'Content-Type': 'application/vnd.android.package-archive',
    'Content-Disposition': `attachment; filename="${safeName}"`,
    'X-Checksum-Sha256': version.sha256,
    'Accept-Ranges': 'bytes',
  };

  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start > end || start >= stat.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      ...headers,
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Content-Length': end - start + 1,
    });
    const stream = fs.createReadStream(filePath, { start, end });
    stream.on('error', () => res.destroy());
    stream.pipe(res);
    return;
  }

  res.writeHead(200, { ...headers, 'Content-Length': stat.size });
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

async function handleAppRepositoryRoutes(req, res, urlPath) {
  if (!urlPath.startsWith('/api/apps')
    && !urlPath.startsWith('/api/app-versions/')
    && !/^\/api\/devices\/[^/]+\/installed-apps$/.test(urlPath)) return false;

  if (req.method === 'POST' && urlPath === '/api/apps/upload') {
    const user = await requireJwt(req, res);
    if (!user) return true;
    const uploadQuery = new URL(req.url, 'http://localhost').searchParams;
    const requestedVisibility = uploadQuery.get('visibility') || 'owner';
    if (!['owner', 'platform', 'shared'].includes(requestedVisibility)) {
      sendJson(res, 400, { error: "visibility must be 'owner', 'platform' or 'shared'" });
      return true;
    }
    if (requestedVisibility !== 'owner' && user.role !== 'top_admin') {
      sendJson(res, 403, { error: 'Only the Top Admin can publish apps platform-wide or to selected administrators' });
      return true;
    }
    await handleUpload(req, res, user);
    return true;
  }

  if (req.method === 'GET' && urlPath === '/api/apps') {
    const user = await requireJwt(req, res);
    if (!user) return true;
    sendJson(res, 200, {
      apps: await appsRepo.listAppsWithLatest(user),
      storage: { usedBytes: apkDirBytes(), quotaBytes: env.APK_DIR_MAX_BYTES || 0 },
    });
    return true;
  }

  const versionsMatch = urlPath.match(/^\/api\/apps\/([^/]+)\/versions$/);
  if (req.method === 'GET' && versionsMatch) {
    const user = await requireJwt(req, res);
    if (!user) return true;
    const app = await appsRepo.findAppById(decodeURIComponent(versionsMatch[1]));
    if (!app || !await appsRepo.canUserSeeApp(user, app)) {
      sendJson(res, 404, { error: 'application not found' });
      return true;
    }
    sendJson(res, 200, { app: appsRepo.formatApp(app), versions: await appsRepo.listVersions(app.id) });
    return true;
  }

  const installedMatch = urlPath.match(/^\/api\/devices\/([^/]+)\/installed-apps$/);
  if (req.method === 'GET' && installedMatch) {
    const user = await requireJwt(req, res);
    if (!user) return true;
    const device = await devicesRepo.findById(decodeURIComponent(installedMatch[1]));
    if (!device) {
      sendJson(res, 404, { error: 'device not found' });
      return true;
    }
    if (!canAccessDevice(user, device)) {
      sendJson(res, 403, { error: 'forbidden' });
      return true;
    }
    const inventory = await deviceAppsRepo.getInventory(device.id);
    sendJson(res, 200, {
      deviceId: device.id,
      available: Boolean(inventory),
      apps: inventory?.apps || [],
      reportedAt: inventory?.reportedAt || null,
    });
    return true;
  }

  const downloadMatch = urlPath.match(/^\/api\/app-versions\/([^/]+)\/download$/);
  if (req.method === 'GET' && downloadMatch) {
    const version = await appsRepo.findVersionById(decodeURIComponent(downloadMatch[1]));
    if (!version) {
      sendJson(res, 404, { error: 'application version not found' });
      return true;
    }
    const app = await appsRepo.findAppById(version.appId);
    if (!await authorizeScopedDownload(req, version.id) && !await authorizeDownload(req, app)) {
      sendJson(res, 401, { error: 'authentication required' });
      return true;
    }
    streamVersion(req, res, version);
    return true;
  }

  return false;
}

module.exports = { handleAppRepositoryRoutes };
