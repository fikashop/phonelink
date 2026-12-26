'use strict';

const { sendJson, parseJsonBody, requireTopAdmin } = require('../auth/middleware');
const usersRepo = require('../db/repositories/usersRepo');
const devicesRepo = require('../db/repositories/devicesRepo');
const locationsRepo = require('../db/repositories/locationsRepo');
const commandsRepo = require('../db/repositories/commandsRepo');
const policiesRepo = require('../db/repositories/policiesRepo');

async function handleTopAdminRoutes(req, res, urlPath) {
  if (!urlPath.startsWith('/api/top-admin')) return false;

  const user = await requireTopAdmin(req, res);
  if (!user) return true;

  if (req.method === 'GET' && urlPath === '/api/top-admin/overview') {
    const users = await usersRepo.listAllWithDeviceCounts();
    const devices = await devicesRepo.listForUser(user);
    const onlineCount = devices.filter((d) => d.isOnline).length;
    const recentAudit = await commandsRepo.listGlobalAudit(25);
    const { databaseSizeBytes } = require('../db/database');
    const dbSize = await databaseSizeBytes();
    sendJson(res, 200, {
      totalAdmins: users.length,
      totalDevices: devices.length,
      onlineDevices: onlineCount,
      offlineDevices: devices.length - onlineCount,
      uptime: process.uptime() * 1000,
      dbSize,
      recentAudit,
    });
    return true;
  }

  if (req.method === 'GET' && urlPath === '/api/top-admin/users') {
    sendJson(res, 200, { users: await usersRepo.listAllWithDeviceCounts() });
    return true;
  }

  const userPatch = urlPath.match(/^\/api\/top-admin\/users\/([^/]+)$/);
  if (req.method === 'PATCH' && userPatch) {
    const targetId = decodeURIComponent(userPatch[1]);
    const target = await usersRepo.findById(targetId);
    if (!target) {
      sendJson(res, 404, { error: 'user not found' });
      return true;
    }
    if (target.role === 'top_admin') {
      sendJson(res, 400, { error: 'cannot suspend top admin' });
      return true;
    }
    const body = await parseJsonBody(req);
    const updated = await usersRepo.setActive(targetId, Boolean(body.isActive));
    sendJson(res, 200, { user: usersRepo.sanitizeUser(updated) });
    return true;
  }

  if (req.method === 'GET' && urlPath === '/api/top-admin/devices') {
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

  if (req.method === 'GET' && urlPath === '/api/top-admin/audit') {
    const url = new URL(req.url, 'http://localhost');
    const limit = Number(url.searchParams.get('limit')) || 100;
    sendJson(res, 200, { audit: await commandsRepo.listGlobalAudit(limit) });
    return true;
  }

  return false;
}

module.exports = { handleTopAdminRoutes };
