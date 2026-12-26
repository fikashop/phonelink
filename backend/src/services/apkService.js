'use strict';

/**
 * Client APK publishing.
 *
 * The relay never guesses which build to hand out. `publishApk()` copies a
 * signed release into the server's APK directory under a versioned, immutable
 * file name and atomically updates `latest.json`. Provisioning QRs then always
 * point at that exact file (with its checksums), so an APK replaced on disk
 * after a QR was generated cannot break an in-flight install.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const env = require('../config/env');

const LATEST_FILE = 'latest.json';

function base64url(buffer) {
  return buffer
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function findSdkTool(tool) {
  const explicit = tool === 'apksigner' ? env.APKSIGNER_PATH : '';
  if (explicit && fs.existsSync(explicit)) return explicit;
  const bases = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(os.homedir(), 'Android', 'Sdk'),
  ].filter(Boolean);
  for (const base of bases) {
    try {
      const buildTools = path.join(base, 'build-tools');
      const versions = fs.readdirSync(buildTools).sort((a, b) =>
        b.localeCompare(a, undefined, { numeric: true })
      );
      for (const version of versions) {
        const candidate = path.join(buildTools, version, tool);
        if (fs.existsSync(candidate)) return candidate;
      }
    } catch {
      // try the next SDK root
    }
  }
  return null;
}

function runTool(tool, args) {
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '';
  const searchPath = [javaBin, process.env.PATH].filter(Boolean).join(path.delimiter);
  return execFileSync(tool, args, {
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, PATH: searchPath },
  });
}

/** Reads versionName/versionCode straight from the APK's manifest. */
function readApkBadging(apkPath) {
  const aapt2 = findSdkTool('aapt2');
  if (aapt2) {
    try {
      const output = runTool(aapt2, ['dump', 'badging', apkPath]);
      const match = output.match(
        /package: name='([^']*)' versionCode='([^']*)' versionName='([^']*)'/
      );
      if (match) {
        const sdk = output.match(/sdkVersion:'([^']*)'/);
        const label = output.match(/application-label[^:]*:'([^']*)'/);
        return {
          packageName: match[1],
          versionCode: Number(match[2]) || 0,
          versionName: match[3] || '',
          minSdk: sdk ? Number(sdk[1]) || null : null,
          label: label ? label[1] : '',
        };
      }
    } catch {
      // fall through to aapt
    }
  }
  const aapt = findSdkTool('aapt');
  if (aapt) {
    try {
      const output = runTool(aapt, ['dump', 'badging', apkPath]);
      const match = output.match(
        /package: name='([^']*)' versionCode='([^']*)' versionName='([^']*)'/
      );
      if (match) {
        const sdk = output.match(/sdkVersion:'([^']*)'/);
        const label = output.match(/application-label[^:]*:'([^']*)'/);
        return {
          packageName: match[1],
          versionCode: Number(match[2]) || 0,
          versionName: match[3] || '',
          minSdk: sdk ? Number(sdk[1]) || null : null,
          label: label ? label[1] : '',
        };
      }
    } catch {
      // ignore
    }
  }
  return { packageName: null, versionCode: 0, versionName: '', minSdk: null, label: '' };
}

function sha256Base64Url(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return base64url(hash.digest());
}

/** base64url of the signing certificate SHA-256, as Android provisioning expects. */
const checksumCache = new Map();

/** Signer certificate SHA-256 (hex) for any APK, bypassing client-specific overrides. */
function signerDigestFor(apkPath) {
  const apksigner = findSdkTool('apksigner');
  if (!apksigner) return null;
  try {
    const output = runTool(apksigner, ['verify', '--print-certs', apkPath]);
    const match = output.match(/certificate SHA-256 digest:\s*([0-9a-fA-F]{64})/);
    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

/** SHA-256 + signer checksum for a file, cached by size and mtime. */
function checksumsFor(apkPath) {
  const stat = fs.statSync(apkPath);
  const key = `${apkPath}:${stat.size}:${stat.mtimeMs}`;
  const cached = checksumCache.get(key);
  if (cached) return cached;
  const value = {
    size: stat.size,
    checksum: sha256Base64Url(apkPath),
    signatureChecksum: signatureChecksum(apkPath),
  };
  checksumCache.set(key, value);
  return value;
}

function signatureChecksum(apkPath) {
  if (env.APK_SIGNATURE_CHECKSUM) return env.APK_SIGNATURE_CHECKSUM;
  try {
    const sidecar = fs.readFileSync(`${apkPath}.sigsha256`, 'utf8').trim();
    if (sidecar) return sidecar;
  } catch {
    // no sidecar
  }
  const apksigner = findSdkTool('apksigner');
  if (!apksigner) return null;
  try {
    const output = runTool(apksigner, ['verify', '--print-certs', apkPath]);
    const match = output.match(/certificate SHA-256 digest:\s*([0-9a-fA-F]{64})/);
    if (match) return base64url(Buffer.from(match[1], 'hex'));
  } catch {
    // signature checksum is optional for the QR
  }
  return null;
}

/** Deletes unreferenced APK blobs and stale (>1h) upload temp files. */
function cleanupOrphanBlobs(referencedSha256) {
  let removed = 0;
  const blobDir = path.join(env.APK_DIR, 'apps');
  try {
    for (const name of fs.readdirSync(blobDir)) {
      if (!/^[a-f0-9]{64}\.apk$/.test(name)) continue;
      if (!referencedSha256.has(name.slice(0, 64))) {
        try {
          // Grace period: an upload renames its blob into place moments
          // before the app_versions row is inserted. Sweeping during that
          // window would delete a live upload (seen in production: a
          // 2.2.1 admin blob vanished, DB row pointed at a missing file).
          const stat = fs.statSync(path.join(blobDir, name));
          if (Date.now() - stat.mtimeMs < 3600_000) continue;
          fs.unlinkSync(path.join(blobDir, name));
          removed += 1;
        } catch { /* ignore */ }
      }
    }
  } catch { /* no apps dir yet */ }
  try {
    const now = Date.now();
    for (const name of fs.readdirSync(env.APK_DIR)) {
      if (!name.startsWith('.upload-') || !name.endsWith('.tmp')) continue;
      try {
        const stat = fs.statSync(path.join(env.APK_DIR, name));
        if (now - stat.mtimeMs > 3600_000) {
          fs.unlinkSync(path.join(env.APK_DIR, name));
          removed += 1;
        }
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  return removed;
}

function latestPath() {
  return path.join(env.APK_DIR, LATEST_FILE);
}

function readLatest() {
  try {
    const raw = JSON.parse(fs.readFileSync(latestPath(), 'utf8'));
    if (!raw || typeof raw.fileName !== 'string') return null;
    const filePath = path.join(env.APK_DIR, raw.fileName);
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (raw.size && stat.size !== raw.size) return null;
    return { ...raw, filePath, size: stat.size };
  } catch {
    return null;
  }
}

function sanitizeSegment(value) {
  return String(value || '')
    .replace(/[^A-Za-z0-9._-]/g, '')
    .slice(0, 40);
}

function publishApk({ sourcePath, versionName, versionCode, keep }) {
  const from = path.resolve(sourcePath);
  const stat = fs.statSync(from);
  if (!stat.isFile() || stat.size === 0) {
    throw new Error(`APK not found or empty: ${from}`);
  }

  const badging = readApkBadging(from);
  const resolvedVersion = versionName || badging.versionName || 'unknown';
  const resolvedCode = Number(versionCode) || badging.versionCode || 0;
  const stamp = new Date()
    .toISOString()
    .replace(/[-:T]/g, '')
    .slice(0, 14);
  const fileName = `PhoneLink-v${sanitizeSegment(resolvedVersion)}-${resolvedCode}-${stamp}.apk`;
  const target = path.join(env.APK_DIR, fileName);

  fs.mkdirSync(env.APK_DIR, { recursive: true });
  fs.copyFileSync(from, target);

  const meta = {
    fileName,
    packageName: badging.packageName || env.PROVISIONING_PACKAGE,
    versionName: resolvedVersion,
    versionCode: resolvedCode,
    size: fs.statSync(target).size,
    checksum: sha256Base64Url(target),
    signatureChecksum: signatureChecksum(target),
    publishedAt: Date.now(),
    source: from,
  };

  fs.writeFileSync(`${target}.json`, JSON.stringify(meta, null, 2));
  const tmp = `${latestPath()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(meta, null, 2));
  fs.renameSync(tmp, latestPath());

  pruneOldBuilds(keep);
  return meta;
}

function pruneOldBuilds(keep) {
  const limit = Number(keep) || env.APK_KEEP;
  if (!Number.isFinite(limit) || limit <= 0) return;
  let entries = [];
  try {
    entries = fs
      .readdirSync(env.APK_DIR)
      .filter((name) => name.endsWith('.apk'))
      .map((name) => {
        const filePath = path.join(env.APK_DIR, name);
        return { name, filePath, at: fs.statSync(filePath).mtimeMs };
      })
      .sort((a, b) => b.at - a.at);
  } catch {
    return;
  }
  const latest = readLatest();
  for (const entry of entries.slice(limit)) {
    if (latest && entry.name === latest.fileName) continue;
    try {
      fs.unlinkSync(entry.filePath);
      fs.unlinkSync(`${entry.filePath}.json`);
    } catch {
      // best effort
    }
  }
}

/** Resolves the APK provisioning should hand out, newest published build first. */
function resolveProvisioningApk() {
  const latest = readLatest();
  if (latest) return { ...latest, urlPath: `/download/${encodeURIComponent(latest.fileName)}` };
  if (fs.existsSync(env.APK_PATH)) {
    return {
      fileName: path.basename(env.APK_PATH),
      filePath: env.APK_PATH,
      versionName: '',
      versionCode: 0,
      publishedAt: null,
      size: fs.statSync(env.APK_PATH).size,
      legacy: true,
      urlPath: '/download/phonelink.apk',
    };
  }
  return null;
}

function resolveDownloadFile(fileName) {
  if (fileName === 'phonelink.apk') {
    const latest = readLatest();
    if (latest) return latest.filePath;
    return fs.existsSync(env.APK_PATH) ? env.APK_PATH : null;
  }
  if (!/^[A-Za-z0-9._-]+\.apk$/.test(fileName)) return null;
  const candidate = path.join(env.APK_DIR, fileName);
  if (!candidate.startsWith(env.APK_DIR + path.sep)) return null;
  return fs.existsSync(candidate) ? candidate : null;
}

module.exports = {
  publishApk,
  resolveProvisioningApk,
  resolveDownloadFile,
  readLatest,
  checksumsFor,
  signatureChecksum,
  signerDigestFor,
  cleanupOrphanBlobs,
  readApkBadging,
  base64url,
};
