'use strict';

const crypto = require('crypto');
const QRCode = require('qrcode');
const { randomToken, hashToken } = require('../auth/jwt');
const { sendJson, parseJsonBody, requireJwt } = require('../auth/middleware');
const pairingRepo = require('../db/repositories/pairingRepo');
const devicesRepo = require('../db/repositories/devicesRepo');
const usersRepo = require('../db/repositories/usersRepo');
const registry = require('../services/deviceRegistry');

function serverBaseUrl(req) {
  const proto = req.headers['x-forwarded-proto'] || 'http';
  const host = req.headers.host || '127.0.0.1';
  return `${proto}://${host}`;
}

async function handlePairingRoutes(req, res, urlPath) {
  // 1. Client initializes a token-based pairing session (displays copyable token, no QR required)
  if (req.method === 'POST' && urlPath === '/api/pairing/init') {
    const body = await parseJsonBody(req);
    const deviceMeta = body.deviceMeta && typeof body.deviceMeta === 'object' ? body.deviceMeta : {};
    const session = await pairingRepo.createPairingSession({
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

  // 2. Client polls pairing status if not using pairing WebSocket
  const statusMatch = urlPath.match(/^\/api\/pairing\/status\/([^/]+)$/);
  if (req.method === 'GET' && statusMatch) {
    const pairingId = decodeURIComponent(statusMatch[1]);
    const url = new URL(req.url, 'http://localhost');
    const token = url.searchParams.get('token') || '';
    const session = await pairingRepo.findById(pairingId);
    if (!session || session.token_hash !== hashToken(token)) {
      sendJson(res, 404, { error: 'pairing session not found' });
      return true;
    }
    if (session.status === 'pending' && session.expires_at < Date.now()) {
      sendJson(res, 200, { status: 'expired' });
      return true;
    }
    if (session.status === 'claimed') {
      const deviceToken = await pairingRepo.consumeIssuedDeviceToken(session.id);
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

  // 3. Admin pastes Client pairingToken to claim the Client device
  if (req.method === 'POST' && urlPath === '/api/pairing/claim') {
    const user = await requireJwt(req, res);
    if (!user) return true;
    const body = await parseJsonBody(req);
    const pairingToken = String(body.pairingToken || '').trim();
    const alias = body.alias ? String(body.alias).trim() : undefined;

    if (!pairingToken) {
      sendJson(res, 400, { error: 'pairingToken is required' });
      return true;
    }

    const session = await pairingRepo.findPendingByToken(pairingToken);
    if (!session) {
      sendJson(res, 404, { error: 'invalid pairing token' });
      return true;
    }
    if (session.status === 'expired') {
      sendJson(res, 410, { error: 'pairing token has expired — refresh token on client phone' });
      return true;
    }
    if (session.status === 'claimed') {
      sendJson(res, 409, { error: 'pairing token already claimed' });
      return true;
    }

    let deviceMeta = {};
    try {
      deviceMeta = JSON.parse(session.device_meta_json || '{}');
    } catch {
      deviceMeta = {};
    }

    const deviceToken = randomToken(32);
    const device = await devicesRepo.upsertPairedDevice({
      id: session.device_id,
      adminId: user.id,
      alias,
      meta: deviceMeta,
      tokenHash: hashToken(deviceToken),
    });

    const pairingWs = registry.pairingSockets.get(session.id);
    if (pairingWs && pairingWs.readyState === 1) {
      await pairingRepo.markClaimed({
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
      await pairingRepo.markClaimed({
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

  // 4. Admin generates an invite QR code for a Client phone to scan
  if (req.method === 'POST' && urlPath === '/api/pairing/admin-invite') {
    const user = await requireJwt(req, res);
    if (!user) return true;
    const body = await parseJsonBody(req);
    const alias = body.alias ? String(body.alias).trim() : null;
    const baseUrl = body.serverUrl ? String(body.serverUrl).replace(/\/+$/, '') : serverBaseUrl(req);

    const invite = await pairingRepo.createAdminInvite({
      adminUserId: user.id,
      alias,
    });
    const qrPayload = JSON.stringify({
      type: 'phonelink-admin-invite',
      version: 2,
      serverUrl: baseUrl,
      inviteToken: invite.inviteToken,
      adminEmail: user.email,
      adminName: user.name,
    });
    const qr = await QRCode.toDataURL(qrPayload, { width: 320, margin: 1 });

    sendJson(res, 201, {
      inviteId: invite.inviteId,
      inviteToken: invite.inviteToken,
      expiresAt: invite.expiresAt,
      qrPayload,
      qr,
    });
    return true;
  }

  // 5. Admin checks invite status to auto-navigate when Client scans the QR
  const inviteStatusMatch = urlPath.match(/^\/api\/pairing\/admin-invite\/([^/]+)$/);
  if (req.method === 'GET' && inviteStatusMatch) {
    const user = await requireJwt(req, res);
    if (!user) return true;
    const inviteId = decodeURIComponent(inviteStatusMatch[1]);
    const invite = await pairingRepo.findAdminInviteById(inviteId);
    if (!invite || (invite.admin_user_id !== user.id && user.role !== 'top_admin')) {
      sendJson(res, 404, { error: 'invite not found' });
      return true;
    }
    sendJson(res, 200, {
      inviteId: invite.id,
      status: invite.status,
      deviceId: invite.claimed_device_id || null,
      expiresAt: invite.expires_at,
    });
    return true;
  }

  // 6. Client scans Admin QR and accepts the invite to link to that Admin
  if (req.method === 'POST' && urlPath === '/api/pairing/accept-invite') {
    const body = await parseJsonBody(req);
    const inviteToken = String(body.inviteToken || '').trim();
    const deviceMeta = body.deviceMeta && typeof body.deviceMeta === 'object' ? body.deviceMeta : {};
    const requestedDeviceId = body.deviceId ? String(body.deviceId).trim() : crypto.randomUUID();

    if (!inviteToken) {
      sendJson(res, 400, { error: 'inviteToken is required' });
      return true;
    }

    const invite = await pairingRepo.findPendingAdminInviteByToken(inviteToken);
    if (!invite) {
      sendJson(res, 404, { error: 'invalid invite QR code' });
      return true;
    }
    if (invite.status === 'expired') {
      sendJson(res, 410, { error: 'invite QR has expired — generate a new QR on the Admin app' });
      return true;
    }
    if (invite.status === 'claimed') {
      sendJson(res, 409, { error: 'invite QR already used — generate a new QR on the Admin app' });
      return true;
    }

    const adminUser = await usersRepo.findById(invite.admin_user_id);
    if (!adminUser || !adminUser.is_active) {
      sendJson(res, 403, { error: 'admin account is inactive' });
      return true;
    }

    const deviceToken = randomToken(32);
    const device = await devicesRepo.upsertPairedDevice({
      id: requestedDeviceId,
      adminId: adminUser.id,
      alias: invite.alias || undefined,
      meta: deviceMeta,
      tokenHash: hashToken(deviceToken),
    });

    await pairingRepo.markAdminInviteClaimed({
      inviteId: invite.id,
      deviceId: device.id,
    });

    const formatted = devicesRepo.formatDevice(device);
    registry.pushLog('phone', `device paired via admin QR to ${adminUser.email}: ${formatted.alias || formatted.model || formatted.id}`, {
      deviceId: device.id,
      adminId: adminUser.id,
    });
    registry.broadcastToWatchers(adminUser.id, {
      t: 'device_paired',
      device: formatted,
    });

    sendJson(res, 200, {
      deviceId: device.id,
      deviceToken,
      adminEmail: adminUser.email,
      adminName: adminUser.name,
      device: formatted,
    });
    return true;
  }

  return false;
}

module.exports = { handlePairingRoutes };
