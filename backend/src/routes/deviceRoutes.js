'use strict';

const env = require('../config/env');
const { sendJson, parseJsonBody, requireAuth, requireScope, getPrincipal, canAccessDevice, extractBearer } = require('../auth/middleware');
const { hashToken } = require('../auth/jwt');
const { check: rateCheck } = require('../services/rateLimiter');
const { SCOPES } = require('../db/repositories/apiKeysRepo');
const devicesRepo = require('../db/repositories/devicesRepo');
const locationsRepo = require('../db/repositories/locationsRepo');
const commandsRepo = require('../db/repositories/commandsRepo');
const policiesRepo = require('../db/repositories/policiesRepo');
const commandDispatcher = require('../services/commandDispatcher');
const registry = require('../services/deviceRegistry');
const usersRepo = require('../db/repositories/usersRepo');

async function handleDeviceRoutes(req, res, urlPath) {
  // Device self-check: the phone calls this on startup to verify it is still registered.
  // Authenticated with the device's own bearer token (not an admin JWT).
  if (req.method === 'GET' && urlPath === '/api/device/me') {
    const raw = extractBearer(req);
    if (!raw) {
      sendJson(res, 401, { error: 'device token required' });
      return true;
    }
    const device = await devicesRepo.findByTokenHash(hashToken(raw));
    if (!device) {
      sendJson(res, 401, { error: 'device not registered' });
      return true;
    }
    const admin = await usersRepo.findById(device.admin_id);
    sendJson(res, 200, {
      registered: true,
      deviceId: device.id,
      name: device.alias || device.name || null,
      model: device.model || null,
      adminEmail: admin ? admin.email : null,
    });
    return true;
  }

  // ── Admin-authenticated device routes below ──────────────────────────────
  if (req.method === 'GET' && urlPath === '/api/devices') {
    const user = await requireAuth(req, res);
    if (!user) return true;
    if (!requireScope(req, res, SCOPES.READ, 'API key requires the devices:read scope')) return true;
    const deviceRows = await devicesRepo.listForUser(user);
    const deviceIds = deviceRows.map((d) => d.id);
    const [locationsByDevice, policiesByDevice] = await Promise.all([
      locationsRepo.getLatestLocationsForDevices(deviceIds, 5),
      policiesRepo.getPoliciesForDevices(deviceIds),
    ]);
    const devices = deviceRows.map((d) => ({
      ...d,
      lastLocations: locationsByDevice.get(d.id) || [],
      policy: policiesByDevice.get(d.id) || null,
    }));
    sendJson(res, 200, { devices });
    return true;
  }

  const deviceMatch = urlPath.match(/^\/api\/devices\/([^/]+)(?:\/(.*))?$/);
  if (!deviceMatch) return false;

  const user = await requireAuth(req, res);
  if (!user) return true;

  const deviceId = decodeURIComponent(deviceMatch[1]);
  const subPath = deviceMatch[2] || '';
  const device = await devicesRepo.findById(deviceId);

  if (!device) {
    sendJson(res, 404, { error: 'device not found' });
    return true;
  }
  if (!canAccessDevice(user, device)) {
    sendJson(res, 403, { error: 'forbidden for this device' });
    return true;
  }

  // API-key principals: reads need devices:read, PATCH/DELETE are JWT-only,
  // and POST /command does its own scope/blocklist checks below.
  const principal = getPrincipal(req);
  const isApiKey = Boolean(principal && principal.authType === 'api_key');
  if (isApiKey && req.method === 'GET') {
    if (!requireScope(req, res, SCOPES.READ, 'API key requires the devices:read scope')) return true;
  }
  if (isApiKey && (req.method === 'PATCH' || req.method === 'DELETE')) {
    sendJson(res, 403, { error: 'API keys cannot perform this action — sign in with your account session' });
    return true;
  }

  if (req.method === 'GET' && subPath === '') {
    sendJson(res, 200, {
      device: devicesRepo.formatDevice(device),
      locations: await locationsRepo.getLatestLocations(device.id, 5),
      policy: await policiesRepo.getByDevice(device.id),
      logs: await commandsRepo.listByDevice(device.id, 30),
    });
    return true;
  }

  if (req.method === 'PATCH' && subPath === '') {
    const body = await parseJsonBody(req);
    const nextAdminId = user.role === 'top_admin' && body.adminId ? String(body.adminId) : undefined;
    const updated = await devicesRepo.updateDeviceAdmin(device.id, {
      alias: body.alias !== undefined ? String(body.alias).trim() : undefined,
      adminId: nextAdminId,
    });
    sendJson(res, 200, { device: devicesRepo.formatDevice(updated) });
    return true;
  }

  if (req.method === 'DELETE' && subPath === '') {
    const ws = registry.deviceSockets.get(device.id);
    if (ws) {
      try {
        registry.send(ws, { t: 'unpaired' });
        ws.close(1000, 'device unpaired');
      } catch {
        // ignore
      }
      registry.deviceSockets.delete(device.id);
    }
    await devicesRepo.removeDevice(device.id);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (req.method === 'GET' && subPath === 'locations') {
    const url = new URL(req.url, 'http://localhost');
    const limit = Number(url.searchParams.get('limit')) || 5;
    sendJson(res, 200, {
      deviceId: device.id,
      locations: await locationsRepo.getLatestLocations(device.id, limit),
    });
    return true;
  }

  if (req.method === 'GET' && subPath === 'logs') {
    const url = new URL(req.url, 'http://localhost');
    const limit = Number(url.searchParams.get('limit')) || 50;
    sendJson(res, 200, {
      deviceId: device.id,
      logs: await commandsRepo.listByDevice(device.id, limit),
    });
    return true;
  }

  if (req.method === 'GET' && subPath === 'screen/latest') {
    const screen = registry.getScreenState(device.id);
    if (!screen.latestFrame) {
      sendJson(res, 404, { error: 'no screen frame cached yet' });
      return true;
    }
    sendJson(res, 200, { frame: screen.latestFrame, streaming: screen.streaming });
    return true;
  }

  if (req.method === 'POST' && subPath === 'command') {
    const body = await parseJsonBody(req, 8 * 1024 * 1024);
    const cmd = String(body.cmd || '').trim();
    if (!cmd) {
      sendJson(res, 400, { error: 'cmd is required' });
      return true;
    }

    let apiKeyId = null;
    if (isApiKey) {
      apiKeyId = principal.apiKey ? principal.apiKey.id : null;
      if (!principal.scopes.includes(SCOPES.COMMAND)) {
        sendJson(res, 403, { ok: false, cmd, error: 'API key requires the devices:command scope' });
        return true;
      }
      const { cmd: resolvedCmd } = commandDispatcher.resolveCmd(cmd, body.args || {});
      if (commandDispatcher.isBlockedForApiKey(resolvedCmd)) {
        sendJson(res, 403, { ok: false, cmd, error: `${resolvedCmd} is blocked for API keys` });
        return true;
      }
      const rate = await rateCheck(apiKeyId ? `apikey:${apiKeyId}` : 'apikey:unknown', 'command', env.RATE_LIMIT_COMMAND);
      if (!rate.allowed) {
        res.setHeader('Retry-After', Math.ceil((rate.reset - Date.now()) / 1000) || '1');
        sendJson(res, 429, { ok: false, cmd, error: 'too many commands for this API key, try again later' });
        return true;
      }
    }

    const timeoutMs = Math.min(120000, Math.max(2000, Number(body.timeoutMs) || 30000));
    try {
      const data = await commandDispatcher.sendRawCommand({
        deviceId: device.id,
        actor: user,
        cmd,
        args: body.args || {},
        confirmPassword: String(body.confirmPassword || ''),
        timeoutMs,
        apiKeyId,
      });
      sendJson(res, 200, { ok: true, cmd, data });
    } catch (err) {
      sendJson(res, err.statusCode || 500, { ok: false, cmd, error: err.message });
    }
    return true;
  }

  return false;
}

module.exports = { handleDeviceRoutes };
