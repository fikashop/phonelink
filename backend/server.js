'use strict';

const http = require('http');
const env = require('./src/config/env');
const { getDb, closeDb } = require('./src/db/database');
const { seedTopAdmin } = require('./src/services/topAdminSeed');
const { handleHttpRequest, lanIps } = require('./src/routes/router');
const { attachWebSockets } = require('./src/ws/gateway');
const deploymentsService = require('./src/services/deploymentsService');

// Initialize SQLite schema and ensure stevengiki201@gmail.com Top Admin exists
getDb();
seedTopAdmin();
try {
  deploymentsService.startScheduler();
} catch (err) {
  console.error('[deployments] scheduler failed to start:', err.message);
}

const server = http.createServer((req, res) => {
  handleHttpRequest(req, res).catch((err) => {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err?.message || 'internal error' }));
    }
  });
});

attachWebSockets(server);

server.listen(env.PORT, env.HOST, () => {
  const ips = lanIps();
  console.log('');
  console.log('  PhoneLink v2 MDM Relay Server');
  console.log('  -----------------------------');
  console.log(`  listening:  ${env.HOST}:${env.PORT}`);
  console.log(`  database:   ${env.DB_PATH}`);
  console.log(`  top admin:  ${env.TOP_ADMIN_EMAIL}`);
  console.log(`  dashboard:  http://localhost:${env.PORT}`);
  console.log(`  web root:   ${env.WEB_PROXY ? `proxied console at ${env.WEB_PROXY} (legacy fallback: ${env.WEB_DIR})` : env.SERVE_WEB ? env.WEB_DIR : 'disabled (PHONELINK_SERVE_WEB=0)'}`);
  for (const ip of ips) {
    console.log(`  on network: http://${ip}:${env.PORT}`);
  }
  console.log('');
});

function shutdown(signal) {
  console.log(`\n${signal} received, shutting down`);
  server.close(() => {
    closeDb();
    process.exit(0);
  });
  setTimeout(() => {
    closeDb();
    process.exit(0);
  }, 500);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
