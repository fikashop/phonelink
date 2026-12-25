'use strict';

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { URL } = require('url');
const env = require('../config/env');
const { sendJson } = require('../auth/middleware');
const { check: rateCheck } = require('../services/rateLimiter');
const { handleAuthRoutes } = require('./authRoutes');
const { handlePairingRoutes } = require('./pairingRoutes');
// const { handleProvisioningRoutes } = require('./provisioningRoutes'); // disabled: Device Owner QR provisioning deferred to future release
const { handleDeviceRoutes } = require('./deviceRoutes');
const { handleApiKeyRoutes } = require('./apiKeyRoutes');
const { handleTopAdminRoutes } = require('./adminRoutes');
const { handleContactRoutes } = require('./contactRoutes');
const { handleAppRepositoryRoutes } = require('./appRepositoryRoutes');
const { handleAppDeploymentsRoutes } = require('./appDeploymentsRoutes');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function lanIps() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) out.push(net.address);
    }
  }
  return out;
}

function clientIp(req) {
  // Behind a single trusted edge proxy (nginx/Caddy), the proxy APPENDS the
  // real client IP as the LAST X-Forwarded-For entry; any earlier entries
  // are client-controlled and must not be trusted (rate-limit spoofing).
  // Falls back to the direct socket address otherwise.
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    const entries = xff.split(',').map((s) => s.trim()).filter(Boolean);
    if (entries.length) return entries[entries.length - 1];
  }
  return (req.socket && req.socket.remoteAddress) || '';
}

function dashboardUrl(req) {
  if (env.DASHBOARD_URL) return env.DASHBOARD_URL;
  const proto = (req.headers['x-forwarded-proto'] || 'http').toLowerCase();
  const host = String(req.headers.host || '');
  if (host) return `${proto}://${host}`;
  const primary = lanIps()[0] || '127.0.0.1';
  return `${proto}://${primary}:${env.PORT}`;
}

// Reverse-proxy page requests to the Next.js console (PHONELINK_WEB_PROXY).
// Falls back to the legacy static web/ only when the console cannot be
// reached at all, so a stopped console never takes the dashboard offline.
function proxyToWebConsole(req, res) {
  let target;
  try {
    target = new URL(env.WEB_PROXY);
  } catch {
    serveStatic(req, res);
    return;
  }
  const headers = { ...req.headers, host: target.host };
  headers['x-forwarded-host'] = req.headers.host || '';
  headers['x-forwarded-proto'] = req.headers['x-forwarded-proto'] || 'http';
  delete headers.connection;
  const proxyReq = http.request({
    hostname: target.hostname,
    port: target.port || 80,
    path: req.url,
    method: req.method,
    headers,
  }, (proxyRes) => {
    res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
    proxyRes.pipe(res);
  });
  proxyReq.setTimeout(30000, () => proxyReq.destroy(new Error('web console proxy timed out')));
  proxyReq.on('error', () => {
    if (!res.headersSent) serveStatic(req, res);
    else res.destroy();
  });
  req.pipe(proxyReq);
}

function serveStatic(req, res) {
  if (!env.SERVE_WEB) {
    sendJson(res, 404, { error: 'not found' });
    return;
  }
  const noCache = {
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    Pragma: 'no-cache',
    Expires: '0',
  };
  const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  let filePath = path.join(env.WEB_DIR, urlPath === '/' ? 'index.html' : urlPath);
  const relative = path.relative(env.WEB_DIR, filePath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      filePath = path.join(env.WEB_DIR, 'index.html');
      fs.readFile(filePath, (err2, data2) => {
        if (err2) {
          res.writeHead(404);
          res.end('not found');
          return;
        }
        res.writeHead(200, { ...noCache, 'Content-Type': MIME['.html'] });
        res.end(data2);
      });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { ...noCache, 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

async function handleHttpRequest(req, res) {
  const origin = req.headers.origin || '';
  const allowOrigin = env.CORS_ORIGIN === '*' ? '*' : origin;
  res.setHeader('Access-Control-Allow-Origin', allowOrigin);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Credentials', env.CORS_ORIGIN !== '*' ? 'true' : 'false');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const ip = clientIp(req);

  // Rate-limit authentication and pairing endpoints exposed to the network.
  const urlPath = new URL(req.url, 'http://localhost').pathname.replace(/\/+$/, '') || '/';
  if (urlPath === '/api/auth/login') {
    const r = rateCheck(ip, 'auth:login', env.RATE_LIMIT_LOGIN);
    if (!r.allowed) {
      res.setHeader('Retry-After', Math.ceil((r.reset - Date.now()) / 1000) || '1');
      return sendJson(res, 429, { error: 'too many login attempts, try again later' });
    }
  } else if (urlPath === '/api/auth/register') {
    const r = rateCheck(ip, 'auth:register', env.RATE_LIMIT_LOGIN);
    if (!r.allowed) {
      res.setHeader('Retry-After', Math.ceil((r.reset - Date.now()) / 1000) || '1');
      return sendJson(res, 429, { error: 'too many registration attempts, try again later' });
    }
  } else if (urlPath === '/api/contact') {
    const r = rateCheck(ip, 'contact', env.RATE_LIMIT_CONTACT);
    if (!r.allowed) {
      res.setHeader('Retry-After', Math.ceil((r.reset - Date.now()) / 1000) || '1');
      return sendJson(res, 429, { error: 'too many messages, try again later' });
    }
  } else if (urlPath.startsWith('/api/pairing/')) {
    const r = rateCheck(ip, 'pairing', env.RATE_LIMIT_PAIRING);
    if (!r.allowed) {
      res.setHeader('Retry-After', Math.ceil((r.reset - Date.now()) / 1000) || '1');
      return sendJson(res, 429, { error: 'too many pairing requests, try again later' });
    }
  }

  if (req.method === 'GET' && urlPath === '/api/info') {
    const ips = lanIps();
    const primary = ips[0] || '127.0.0.1';
    const proto = (req.headers['x-forwarded-proto'] || 'http').toLowerCase();
    const host = String(req.headers.host || '');
    const qrHost = env.QR_HOST || (host ? host.split(':')[0] : primary);
    sendJson(res, 200, {
      version: 2,
      ips,
      port: env.PORT,
      qrHost,
      qrPort: env.QR_PORT,
      scheme: proto,
      allowRegistration: env.ALLOW_OPEN_REGISTER,
      topAdminEmail: env.TOP_ADMIN_EMAIL,
      dashboard: dashboardUrl(req),
    });
    return;
  }

  try {
    if (await handleContactRoutes(req, res, urlPath)) return;
    if (await handleAppRepositoryRoutes(req, res, urlPath)) return;
    if (await handleAppDeploymentsRoutes(req, res, urlPath)) return;
    if (await handleAuthRoutes(req, res, urlPath)) return;
    if (await handlePairingRoutes(req, res, urlPath)) return;
    // if (await handleProvisioningRoutes(req, res, urlPath)) return; // disabled: Device Owner QR provisioning deferred to future release
    if (await handleApiKeyRoutes(req, res, urlPath)) return;
    if (await handleDeviceRoutes(req, res, urlPath)) return;
    if (await handleTopAdminRoutes(req, res, urlPath)) return;
  } catch (err) {
    sendJson(res, err.statusCode || 500, { error: err.message || 'internal error' });
    return;
  }

  if (urlPath.startsWith('/api/')) {
    sendJson(res, 404, { error: 'unknown api endpoint' });
    return;
  }

  if (env.WEB_PROXY) {
    proxyToWebConsole(req, res);
    return;
  }

  serveStatic(req, res);
}

module.exports = { handleHttpRequest, lanIps };
