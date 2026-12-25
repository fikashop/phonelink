'use strict';

const { sendJson, parseJsonBody, requireJwt } = require('../auth/middleware');
const env = require('../config/env');
const deploymentsService = require('../services/deploymentsService');

function baseUrl(req) {
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim() || 'http';
  const host = req.headers.host || `127.0.0.1:${env.PORT}`;
  return `${proto}://${host}`;
}

async function handleAppDeploymentsRoutes(req, res, urlPath) {
  if (!urlPath.startsWith('/api/deployments')) return false;

  if (urlPath === '/api/deployments') {
    const user = await requireJwt(req, res);
    if (!user) return true;
    if (req.method === 'GET') {
      sendJson(res, 200, { deployments: await deploymentsService.listDeploymentsForUser(user) });
      return true;
    }
    if (req.method === 'POST') {
      const body = await parseJsonBody(req, 64 * 1024);
      const deployment = await deploymentsService.createDeployment({ actor: user, body, baseUrl: baseUrl(req) });
      sendJson(res, 201, { deployment });
      return true;
    }
    return false;
  }

  const match = urlPath.match(/^\/api\/deployments\/([^/]+)(?:\/(cancel|retry-failed))?$/);
  if (!match) return false;

  const user = await requireJwt(req, res);
  if (!user) return true;
  const id = decodeURIComponent(match[1]);
  const action = match[2] || null;

  if (req.method === 'GET' && !action) {
    sendJson(res, 200, { deployment: await deploymentsService.getDeploymentForUser(user, id) });
    return true;
  }
  if (req.method === 'POST' && action === 'cancel') {
    sendJson(res, 200, { deployment: await deploymentsService.cancelDeployment(user, id) });
    return true;
  }
  if (req.method === 'POST' && action === 'retry-failed') {
    const deployment = await deploymentsService.retryFailed(user, id, baseUrl(req));
    sendJson(res, 200, { deployment });
    return true;
  }

  return false;
}

module.exports = { handleAppDeploymentsRoutes };
