'use strict';

const QRCode = require('qrcode');
const { randomToken, hashToken } = require('../auth/jwt');
const { sendJson, parseJsonBody, requireAuth } = require('../auth/middleware');
const pairingRepo = require('../db/repositories/pairingRepo');
const devicesRepo = require('../db/repositories/devicesRepo');
const registry = require('../services/deviceRegistry');

function serverBaseUrl(req) {
  const proto = req.headers['x-forwarded-proto'] || 'http';
  const host = req.headers.host || '127.0.0.1';
  return `${proto}://${host}`;
}

async function handlePairingRoutes(req, res, urlPath) {
  // Client initializes a QR pairing session
  if (req.method === 'POST' && urlPath === '/api/pairing/init') {
    const body = await parseJsonBody(req);
    const deviceMeta = body.deviceMeta && typeof body.deviceMeta === 'object' ? body.deviceMeta : {};
    const session = pairingRepo.createPairingSession({
      deviceId: body.deviceId ? String(body.deviceId) : undefined,
      deviceMeta,
    });
    const baseUrl = body.serverUrl ? String(body.serverUrl).replace(/\/+$/, '') : serverBaseUrl(req);
    const qrPayload = JSON.stringify({
      type: 'phonelink-pair',
      version: 2,
      serverUrl: baseUrl,
      pairingToken: session.pairingToken,
      deviceId: session.deviceId,
      model: deviceMeta.model || deviceMeta.name || 'Android Phone',
    });
    const qr = await QRCode.toDataURL(qrPayload, { width: 320, margin: 1 });
    sendJson(res, 201, {
      pairingId: session.pairingId,
      pairingToken: session.pairingToken,
      deviceId: session.deviceId,
      expiresAt: session.expiresAt,
      qrPayload,
      qr,
    });
    return true;
  }

  // Client polls pairing status if not using pairing WebSocket
  const statusMatch = urlPath.match(/^\/api\/pairing\/status\/([^/]+)$/);
  if (req.method === 'GET' && statusMatch) {
    const pairingId = decodeURIComponent(statusMatch[1]);
    const url = new URL(req.url, 'http://localhost');
    const token = url.searchParams.get('token') || '';
    const session = pairingRepo.findById(pairingId);
    if (!session || session.token_hash !== hashToken(token)) {
      sendJson(res, 404, { error: 'pairing session not found' });
      return true;
    }
    if (session.status === 'pending' && session.expires_at < Date.now()) {
      sendJson(res, 200, { status: 'expired' });
      return true;
    }
    if (session.status === 'claimed') {
      const deviceToken = pairingRepo.consumeIssuedDeviceToken(session.id);
      sendJson(res, 200, {
        status: 'claimed',
        deviceId: session.device_id,
        deviceToken,
      });
      return true;
    }
    sendJson(res, 200, { status: session.status });
    return true;
  }

  // Admin scans Client QR and claims the Client device
  if (req.method === 'POST' && urlPath === '/api/pairing/claim') {
    const user = requireAuth(req, res);
    if (!user) return true;
    const body = await parseJsonBody(req);
    const pairingToken = String(body.pairingToken || '').trim();
    const alias = body.alias ? String(body.alias).trim() : undefined;

    if (!pairingToken) {
      sendJson(res, 400, { error: 'pairingToken is required' });
      return true;
    }

    const session = pairingRepo.findPendingByToken(pairingToken);
    if (!session) {
      sendJson(res, 404, { error: 'invalid pairing token' });
      return true;
    }
    if (session.status === 'expired') {
      sendJson(res, 410, { error: 'pairing QR has expired — refresh QR on client phone' });
      return true;
    }
    if (session.status === 'claimed') {
      sendJson(res, 409, { error: 'pairing QR already claimed' });
      return true;
    }

    let deviceMeta = {};
    try {
      deviceMeta = JSON.parse(session.device_meta_json || '{}');
    } catch {
      deviceMeta = {};
    }

    const deviceToken = randomToken(32);
    const device = devicesRepo.upsertPairedDevice({
      id: session.device_id,
      adminId: user.id,
      alias,
      meta: deviceMeta,
      tokenHash: hashToken(deviceToken),
    });

    const pairingWs = registry.pairingSockets.get(session.id);
    if (pairingWs && pairingWs.readyState === 1) {
      // Deliver immediately over pairing WS and clear stored token
      pairingRepo.markClaimed({
        sessionId: session.id,
        adminUserId: user.id,
        issuedDeviceToken: null,
      });
      registry.sendWs(pairingWs, {
        t: 'paired',
        deviceId: device.id,
        deviceToken,
        adminEmail: user.email,
        adminName: user.name,
      });
    } else {
      pairingRepo.markClaimed({
        sessionId: session.id,
        adminUserId: user.id,
        issuedDeviceToken: deviceToken,
      });
    }

    const formatted = devicesRepo.formatDevice(device);
    registry.pushLog('phone', `device paired to ${user.email}: ${formatted.alias || formatted.model || formatted.id}`, {
      deviceId: device.id,
      adminId: user.id,
    });
    registry.broadcastToWatchers(user.id, {
      t: 'device_paired',
      device: formatted,
    });

    sendJson(res, 200, { device: formatted });
    return true;
  }

  return false;
}

module.exports = { handlePairingRoutes };
