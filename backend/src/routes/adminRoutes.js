'use strict';

const { sendJson, parseJsonBody, requireTopAdmin } = require('../auth/middleware');
const usersRepo = require('../db/repositories/usersRepo');
const devicesRepo = require('../db/repositories/devicesRepo');
const locationsRepo = require('../db/repositories/locationsRepo');
const commandsRepo = require('../db/repositories/commandsRepo');
const policiesRepo = require('../db/repositories/policiesRepo');

async function handleTopAdminRoutes(req, res, urlPath) {
  if (!urlPath.startsWith('/api/top-admin')) return false;

  const user = requireTopAdmin(req, res);
  if (!user) return true;

  if (req.method === 'GET' && urlPath === '/api/top-admin/overview') {
    const users = usersRepo.listAllWithDeviceCounts();
    const devices = devicesRepo.listForUser(user);
    const onlineCount = devices.filter((d) => d.isOnline).length;
    const recentAudit = commandsRepo.listGlobalAudit(25);
    const { statSync } = require('fs');
    const env = require('../config/env');
    let dbSize = 0;
    try { dbSize = statSync(env.DB_PATH).size; } catch { dbSize = 0; }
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
    sendJson(res, 200, { users: usersRepo.listAllWithDeviceCounts() });
    return true;
  }

  const userPatch = urlPath.match(/^\/api\/top-admin\/users\/([^/]+)$/);
  if (req.method === 'PATCH' && userPatch) {
    const targetId = decodeURIComponent(userPatch[1]);
    const target = usersRepo.findById(targetId);
    if (!target) {
      sendJson(res, 404, { error: 'user not found' });
      return true;
    }
    if (target.role === 'top_admin') {
      sendJson(res, 400, { error: 'cannot suspend top admin' });
      return true;
    }
    const body = await parseJsonBody(req);
    const updated = usersRepo.setActive(targetId, Boolean(body.isActive));
    sendJson(res, 200, { user: usersRepo.sanitizeUser(updated) });
    return true;
  }

  if (req.method === 'GET' && urlPath === '/api/top-admin/devices') {
    const devices = devicesRepo.listForUser(user).map((d) => ({
      ...d,
      lastLocations: locationsRepo.getLatestLocations(d.id, 5),
      policy: policiesRepo.getByDevice(d.id),
    }));
    sendJson(res, 200, { devices });
    return true;
  }

  if (req.method === 'GET' && urlPath === '/api/top-admin/audit') {
    const url = new URL(req.url, 'http://localhost');
    const limit = Number(url.searchParams.get('limit')) || 100;
    sendJson(res, 200, { audit: commandsRepo.listGlobalAudit(limit) });
    return true;
  }

  return false;
}

module.exports = { handleTopAdminRoutes };
