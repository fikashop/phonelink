'use strict';

// Device Owner QR provisioning (Managed Provisioning): generates a QR payload
// for a factory-reset phone's Setup Wizard, and serves the exact published
// agent APK (with its checksums) for the wizard to download during setup.
// This complements — does not replace — ADB provisioning
// (`adb shell dpm set-device-owner ...`), which remains supported for
// already-running devices and as a fallback if QR setup fails.

const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const env = require('../config/env');
const { sendJson, parseJsonBody, requireJwt } = require('../auth/middleware');
const pairingRepo = require('../db/repositories/pairingRepo');
const apkService = require('../services/apkService');

const APK_URL_PATH = '/download/phonelink.apk';
const DOWNLOAD_PATTERN = /^\/download\/([A-Za-z0-9._-]+\.apk)$/;

function provisioningBaseUrl(req) {
  if (env.DASHBOARD_URL) return env.DASHBOARD_URL.replace(/\/+$/, '');
  const proto = (req.headers['x-forwarded-proto'] || 'http').toString().toLowerCase();
  const host = String(req.headers.host || '127.0.0.1');
  return `${proto}://${host}`;
}

function serveFile(req, res, filePath) {
  if (!filePath) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('APK not found. Publish one with: npm run publish-apk');
    return;
  }

  const stat = fs.statSync(filePath);
  const total = stat.size;
  const headers = {
    'Content-Type': 'application/vnd.android.package-archive',
    'Content-Disposition': `attachment; filename="${path.basename(filePath)}"`,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };

  if (req.headers.range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range));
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
    fs.createReadStream(filePath, { start, end })
      .on('error', () => res.destroy())
      .pipe(res);
    return;
  }

  res.writeHead(200, { ...headers, 'Content-Length': total });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(filePath)
    .on('error', () => res.destroy())
    .pipe(res);
}

async function handleProvisioningRoutes(req, res, urlPath) {
  const isRead = req.method === 'GET' || req.method === 'HEAD';
  if (isRead && urlPath === APK_URL_PATH) {
    serveFile(req, res, apkService.resolveDownloadFile('phonelink.apk'));
    return true;
  }

  const downloadMatch = DOWNLOAD_PATTERN.exec(urlPath);
  if (isRead && downloadMatch) {
    serveFile(req, res, apkService.resolveDownloadFile(downloadMatch[1]));
    return true;
  }

  if (req.method === 'POST' && urlPath === '/api/provisioning/qr') {
    const user = await requireJwt(req, res);
    if (!user) return true;

    const apk = apkService.resolveProvisioningApk();
    if (!apk) {
      sendJson(res, 409, {
        error:
          'No client APK published. Build the release APK, then run `npm run publish-apk` in backend/ (or set PHONELINK_APK_PATH / PHONELINK_APK_URL).',
      });
      return true;
    }

    const body = await parseJsonBody(req);
    const alias = body.alias ? String(body.alias).trim() : null;
    const baseUrl = body.serverUrl
      ? String(body.serverUrl).replace(/\/+$/, '')
      : provisioningBaseUrl(req);

    const wifiSsid = body.wifiSsid ? String(body.wifiSsid).trim() : null;
    const wifiPassword = body.wifiPassword != null ? String(body.wifiPassword) : null;
    const wifiHidden = body.wifiHidden === true;

    let apkUrl;
    if (/^https?:\/\//i.test(env.APK_URL)) {
      apkUrl = env.APK_URL;
    } else {
      const relative = env.APK_URL || apk.urlPath || APK_URL_PATH;
      apkUrl = `${baseUrl}${relative.startsWith('/') ? '' : '/'}${relative}`;
    }

    const checksums = await apkService.checksumsFor(apk.filePath);
    const invite = await pairingRepo.createAdminInvite({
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
      payload['android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_SIGNATURE_CHECKSUM'] =
        checksums.signatureChecksum;
    }

    if (wifiSsid) {
      payload['android.app.extra.PROVISIONING_WIFI_SSID'] = wifiSsid;
      payload['android.app.extra.PROVISIONING_WIFI_PASSWORD'] = wifiPassword || '';
      payload['android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE'] = wifiPassword ? 'PSK' : 'NONE';
      if (wifiHidden) payload['android.app.extra.PROVISIONING_WIFI_HIDDEN'] = true;
    }

    const warnings = [];
    if (!checksums.signatureChecksum) {
      warnings.push(
        'Signature checksum unavailable — set PHONELINK_APK_SIGNATURE_CHECKSUM or install apksigner/java so the device can verify the APK signer.'
      );
    }
    if (!/^https:\/\//i.test(apkUrl)) {
      warnings.push(
        `Android 12+ Setup Wizard refuses to download the APK over plain HTTP (${apkUrl}). Serve it over HTTPS with a certificate the phone trusts, then generate a new QR.`
      );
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
      apkFile: apk.fileName,
      apkSize: checksums.size,
      apkChecksum: checksums.checksum,
      signatureChecksum: checksums.signatureChecksum,
      versionName: apk.versionName || null,
      versionCode: apk.versionCode || null,
      publishedAt: apk.publishedAt || null,
      inviteId: invite.inviteId,
      expiresAt: invite.expiresAt,
      component: env.PROVISIONING_COMPONENT,
      packageName: env.PROVISIONING_PACKAGE,
      warning: warnings.length ? warnings.join(' ') : null,
    });
    return true;
  }

  return false;
}

module.exports = { handleProvisioningRoutes, APK_URL_PATH };
