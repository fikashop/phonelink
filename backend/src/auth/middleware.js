'use strict';

const { URL } = require('url');
const { verifyJwt } = require('./jwt');
const usersRepo = require('../db/repositories/usersRepo');

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function parseJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('request body too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function extractBearer(req) {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const url = new URL(req.url, 'http://localhost');
  return url.searchParams.get('token') || '';
}

function resolveUserFromToken(token) {
  const claims = verifyJwt(token);
  if (!claims || !claims.sub) return null;
  const user = usersRepo.findById(claims.sub);
  if (!user || !user.is_active) return null;
  return user;
}

function requireAuth(req, res) {
  const token = extractBearer(req);
  const user = resolveUserFromToken(token);
  if (!user) {
    sendJson(res, 401, { error: 'authentication required' });
    return null;
  }
  return user;
}

function requireTopAdmin(req, res) {
  const user = requireAuth(req, res);
  if (!user) return null;
  if (user.role !== 'top_admin') {
    sendJson(res, 403, { error: 'top admin privileges required' });
    return null;
  }
  return user;
}

function canAccessDevice(user, device) {
  if (!user || !device) return false;
  if (user.role === 'top_admin') return true;
  return device.admin_id === user.id;
}

module.exports = {
  sendJson,
  parseJsonBody,
  extractBearer,
  resolveUserFromToken,
  requireAuth,
  requireTopAdmin,
  canAccessDevice,
};
