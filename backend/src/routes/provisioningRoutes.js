'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const QRCode = require('qrcode');
const env = require('../config/env');
const { sendJson, parseJsonBody, requireAuth } = require('../auth/middleware');
const pairingRepo = require('../db/repositories/pairingRepo');

const APK_URL_PATH = '/download/phonelink.apk';
const checksumCache = new Map();

function base64url(buffer) {
  return buffer
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function provisioningBaseUrl(req) {
  if (env.DASHBOARD_URL) return env.DASHBOARD_URL.replace(/\/+$/, '');
  const proto = (req.headers['x-forwarded-proto'] || 'http').toString().toLowerCase();
  const host = String(req.headers.host || '127.0.0.1');
  return `${proto}://${host}`;
}

function findApksigner() {
  if (env.APKSIGNER_PATH) {
    return fs.existsSync(env.APKSIGNER_PATH) ? env.APKSIGNER_PATH : null;
  }
  const bases = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(os.homedir(), 'Android', 'Sdk'),
  ].filter(Boolean);
  for (const base of bases) {
    try {
      const buildTools = path.join(base, 'build-tools');
      const versions = fs.readdirSync(buildTools).sort().reverse();
      for (const version of versions) {
        const candidate = path.join(buildTools, version, 'apksigner');
        if (fs.existsSync(candidate)) return candidate;
      }
    } catch {
      // try the next SDK root
    }
  }
  return null;
}

function resolveSignatureChecksum(apkPath) {
  if (env.APK_SIGNATURE_CHECKSUM) return env.APK_SIGNATURE_CHECKSUM;
  try {
    const sidecar = fs.readFileSync(`${apkPath}.sigsha256`, 'utf8').trim();
    if (sidecar) return sidecar;
  } catch {
    // no sidecar
  }
  const apksigner = findApksigner();
  if (!apksigner) return null;
  try {
    const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '';
    const searchPath = [javaBin, process.env.PATH].filter(Boolean).join(path.delimiter);
    const output = execFileSync(apksigner, ['verify', '--print-certs', apkPath], {
      encoding: 'utf8',
      timeout: 30_000,
      env: { ...process.env, PATH: searchPath },
    });
    const match = output.match(/certificate SHA-256 digest:\s*([0-9a-fA-F]{64})/);
    if (match) return base64url(Buffer.from(match[1], 'hex'));
  } catch {
    // apksigner/java unavailable — caller may omit the optional signature checksum
  }
  return null;
}

async function apkChecksums(apkPath) {
  const stat = fs.statSync(apkPath);
  const cacheKey = `${apkPath}:${stat.size}:${stat.mtimeMs}`;
  if (checksumCache.has(cacheKey)) return checksumCache.get(cacheKey);

  const digest = await new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(apkPath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest()));
  });

  const value = {
    size: stat.size,
    checksum: base64url(digest),
    signatureChecksum: resolveSignatureChecksum(apkPath),
  };
  checksumCache.set(cacheKey, value);
  return value;
}

function serveApk(req, res) {
  let stat;
  try {
    stat = fs.statSync(env.APK_PATH);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`APK not found at ${env.APK_PATH}. Build the release APK or set PHONELINK_APK_PATH.`);
    return;
  }

  const total = stat.size;
  const headers = {
    'Content-Type': 'application/vnd.android.package-archive',
    'Content-Disposition': 'attachment; filename="phonelink.apk"',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };

  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(range));
    if (!match) {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    let start = match[1] ? Number(match[1]) : 0;
    let end = match[2] ? Number(match[2]) : total - 1;
    if (!match[1] && match[2]) {
      start = Math.max(total - Number(match[2]), 0);
      end = total - 1;
    }
    if (start > end || start >= total) {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    end = Math.min(end, total - 1);
    res.writeHead(206, {
      ...headers,
      'Content-Length': end - start + 1,
      'Content-Range': `bytes ${start}-${end}/${total}`,
    });
    fs.createReadStream(env.APK_PATH, { start, end })
      .on('error', () => res.destroy())
      .pipe(res);
    return;
  }

  res.writeHead(200, { ...headers, 'Content-Length': total });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(env.APK_PATH)
    .on('error', () => res.destroy())
    .pipe(res);
}

async function handleProvisioningRoutes(req, res, urlPath) {
  if ((req.method === 'GET' || req.method === 'HEAD') && urlPath === APK_URL_PATH) {
    serveApk(req, res);
    return true;
  }

  if (req.method === 'POST' && urlPath === '/api/provisioning/qr') {
    const user = requireAuth(req, res);
    if (!user) return true;

    if (!fs.existsSync(env.APK_PATH)) {
      sendJson(res, 409, {
        error: `Release APK not found at ${env.APK_PATH}. Build it or set PHONELINK_APK_PATH.`,
      });
      return true;
    }

    const body = await parseJsonBody(req);
    const alias = body.alias ? String(body.alias).trim() : null;
    const baseUrl = body.serverUrl
      ? String(body.serverUrl).replace(/\/+$/, '')
      : provisioningBaseUrl(req);
    let apkUrl;
    if (/^https?:\/\//i.test(env.APK_URL)) {
      apkUrl = env.APK_URL;
    } else {
      const relative = env.APK_URL || APK_URL_PATH;
      apkUrl = `${baseUrl}${relative.startsWith('/') ? '' : '/'}${relative}`;
    }

    const checksums = await apkChecksums(env.APK_PATH);
    const invite = pairingRepo.createAdminInvite({
      adminUserId: user.id,
      alias,
      ttlMs: env.PROVISIONING_INVITE_TTL_MS,
    });

    const adminExtras = {
      serverUrl: baseUrl,
      inviteToken: invite.inviteToken,
      adminEmail: user.email,
      adminName: user.name,
    };
    if (alias) adminExtras.alias = alias;

    const payload = {
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': env.PROVISIONING_COMPONENT,
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_NAME': env.PROVISIONING_PACKAGE,
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': apkUrl,
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_CHECKSUM': checksums.checksum,
      'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': true,
      'android.app.extra.PROVISIONING_SKIP_ENCRYPTION': false,
      'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': adminExtras,
    };
    if (checksums.signatureChecksum) {
      payload['android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_SIGNATURE_CHECKSUM'] = checksums.signatureChecksum;
    }

    const qrPayload = JSON.stringify(payload);
    const qr = await QRCode.toDataURL(qrPayload, {
      width: 480,
      margin: 1,
      errorCorrectionLevel: 'M',
    });

    sendJson(res, 201, {
      qr,
      qrPayload,
      apkUrl,
      apkSize: checksums.size,
      apkChecksum: checksums.checksum,
      signatureChecksum: checksums.signatureChecksum,
      inviteId: invite.inviteId,
      expiresAt: invite.expiresAt,
      component: env.PROVISIONING_COMPONENT,
      packageName: env.PROVISIONING_PACKAGE,
      warning: checksums.signatureChecksum
        ? null
        : 'Signature checksum unavailable — set PHONELINK_APK_SIGNATURE_CHECKSUM or install apksigner/java so the device can verify the APK signer.',
    });
    return true;
  }

  return false;
}

module.exports = { handleProvisioningRoutes, APK_URL_PATH };
