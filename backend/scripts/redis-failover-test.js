'use strict';

// Redis interruption / fail-open test:
//  seed -> warm cache -> KILL redis -> exercise auth, location write+read,
//  device command, password change (old token must die) -> restore redis
//  -> verify all data intact. PostgreSQL is the source of truth throughout.
//
// Prerequisites: Docker containers phonelink-pg-test (postgres:14 on
// 55432, database phonelink_failover, password testpass) and
// phonelink-redis-test (redis on 56379) running, e.g.:
//   docker run -d --name phonelink-pg-test -e POSTGRES_PASSWORD=testpass \
//     -e POSTGRES_DB=phonelink_failover -p 55432:5432 postgres:14
//   docker run -d --name phonelink-redis-test -p 56379:6379 redis:7-alpine
// Run: node backend/scripts/redis-failover-test.js

const { spawn, execFileSync } = require('child_process');
const path = require('path');
const { WebSocket } = require('ws');

const PORT = 17891;
const BASE = `http://127.0.0.1:${PORT}`;
const REDIS_CONTAINER = 'phonelink-redis-test';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(label, ok, extra = '') {
  console.log(`${ok ? '  ok   ' : '  FAIL '} ${label}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failures += 1;
}

async function api(method, pathname, body = null, token = '') {
  const started = Date.now();
  const res = await fetch(BASE + pathname, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  let parsed = text;
  try { parsed = JSON.parse(text); } catch { /* keep raw */ }
  return { status: res.status, body: parsed, ms: Date.now() - started };
}

function redisCli(args) {
  return execFileSync('docker', ['exec', REDIS_CONTAINER, 'redis-cli', '-n', '15', ...args], { encoding: 'utf8' }).trim();
}

async function waitRedisUp() {
  for (let i = 0; i < 40; i += 1) {
    try {
      if (redisCli(['ping']).includes('PONG')) return true;
    } catch { /* not up yet */ }
    await sleep(1000);
  }
  return false;
}

async function main() {
  const server = spawn('node', [path.join(__dirname, '..', 'server.js'), String(PORT)], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PHONELINK_DATABASE_URL: 'postgresql://postgres:testpass@127.0.0.1:55432/phonelink_failover',
      PHONELINK_REDIS_URL: 'redis://127.0.0.1:56379/15',
      PHONELINK_TOP_ADMIN_PASSWORD: 'FailoverPass123!',
      PHONELINK_DB_PATH: '/tmp/opencode/failover.db',
      PHONELINK_APK_DIR: '/tmp/opencode/failover-apk',
      PHONELINK_RATE_LIMIT_LOGIN: '1000000',
      PHONELINK_RATE_LIMIT_PAIRING: '1000000',
      PHONELINK_RATE_LIMIT_COMMAND: '1000000',
      PHONELINK_RATE_LIMIT_CONTACT: '1000000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', (d) => { serverLog += d; });
  server.stderr.on('data', (d) => { serverLog += d; });

  let deviceWs = null;
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i += 1) {
      try { up = (await api('GET', '/api/info')).status === 200; } catch { /* retry */ }
      if (!up) await sleep(500);
    }
    check('server starts (PG+Redis)', up, serverLog.slice(-300));

    const reg = await api('POST', '/api/auth/register', { email: 'failover@example.com', name: 'Failover', password: 'password123' });
    check('register admin', reg.status === 201);
    const adminToken = reg.body.token;
    const adminId = reg.body.user.id;

    const pair = await api('POST', '/api/pairing/init', { deviceMeta: { model: 'SM-FAILOVER', brand: 'samsung' } });
    const claim = await api('POST', '/api/pairing/claim', { pairingToken: pair.body.pairingToken, alias: 'FailoverPhone' }, adminToken);
    check('claim device', claim.status === 200);
    const deviceId = claim.body.device.id;
    const poll = await api('GET', `/api/pairing/status/${pair.body.pairingId}?token=${pair.body.pairingToken}`);
    check('poll device token', poll.body?.status === 'claimed' && Boolean(poll.body?.deviceToken));

    deviceWs = new WebSocket(`ws://127.0.0.1:${PORT}/ws/device?token=${encodeURIComponent(poll.body.deviceToken)}`);
    deviceWs.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (msg.t === 'cmd') {
        deviceWs.send(JSON.stringify({ t: 'res', id: msg.id, cmd: msg.cmd, ok: true, data: msg.cmd === 'ping' ? { pong: Date.now() } : { result: 'ok' } }));
      }
    });
    await new Promise((res, rej) => { deviceWs.on('open', res); deviceWs.on('error', rej); });
    deviceWs.send(JSON.stringify({
      t: 'hello',
      device: { name: 'FailoverPhone', model: 'SM-FAILOVER', brand: 'samsung', os: 'android', osVersion: '14', sdk: 34 },
      ip: '10.0.0.1', battery: { level: 80 }, grants: { admin: true, deviceOwner: true }, network: {},
    }));
    deviceWs.send(JSON.stringify({ t: 'location', latitude: -1.29, longitude: 36.82, accuracy: 10, recordedAt: 1730000001000 }));
    await sleep(800);

    const locs1 = await api('GET', `/api/devices/${deviceId}/locations?limit=5`, null, adminToken);
    check('location L1 stored before outage', locs1.status === 200 && (locs1.body.locations || []).some((l) => Math.abs(l.latitude - -1.29) < 1e-9), `status=${locs1.status}`);
    const me1 = await api('GET', '/api/auth/me', null, adminToken);
    check('auth/me before outage', me1.status === 200);
    let keysBefore = '';
    try { keysBefore = redisCli(['keys', '*']); } catch { /* ignore */ }
    check('cache warmed (redis keys exist)', keysBefore.includes('phonelink:user:') && keysBefore.includes('phonelink:loc:'), keysBefore.split('\n').slice(0, 3).join(','));

    // ---- KILL REDIS ----
    console.log('[failover] killing redis...');
    execFileSync('docker', ['kill', REDIS_CONTAINER], { encoding: 'utf8' });
    await sleep(1000);

    const meDown = await api('GET', '/api/auth/me', null, adminToken);
    check('auth/me during outage (DB fallback)', meDown.status === 200, `status=${meDown.status} ${meDown.ms}ms ${JSON.stringify(meDown.body).slice(0, 120)}`);

    deviceWs.send(JSON.stringify({ t: 'location', latitude: -1.3, longitude: 36.83, accuracy: 9, recordedAt: 1730000002000 }));
    await sleep(800);
    const locsDown = await api('GET', `/api/devices/${deviceId}/locations?limit=5`, null, adminToken);
    check('location L2 written+read during outage', locsDown.status === 200 && (locsDown.body.locations || []).some((l) => Math.abs(l.latitude - -1.3) < 1e-9), `status=${locsDown.status} ${JSON.stringify(locsDown.body).slice(0, 200)}`);

    const pingDown = await api('POST', `/api/devices/${deviceId}/command`, { cmd: 'ping', timeoutMs: 20000 }, adminToken);
    check('device ping during outage', pingDown.status === 200 && pingDown.body?.ok === true, `status=${pingDown.status} ${JSON.stringify(pingDown.body).slice(0, 150)}`);

    const chpw = await api('POST', '/api/auth/change-password', { currentPassword: 'password123', newPassword: 'newpass456' }, adminToken);
    check('password change during outage', chpw.status === 200, `status=${chpw.status}`);
    const meOld = await api('GET', '/api/auth/me', null, adminToken);
    check('old token revoked after change (during outage)', meOld.status === 401, `status=${meOld.status}`);
    await sleep(1200); // JWT iat is second-granular; cross a second boundary before re-login
    const login2 = await api('POST', '/api/auth/login', { email: 'failover@example.com', password: 'newpass456' });
    check('login with new password during outage', login2.status === 200 && Boolean(login2.body?.token));
    const adminToken2 = login2.body.token;

    const devListDown = await api('GET', '/api/devices', null, adminToken2);
    check('devices list during outage', devListDown.status === 200 && (devListDown.body.devices || []).some((d) => d.id === deviceId), `status=${devListDown.status}`);

    // ---- RESTORE REDIS ----
    console.log('[failover] restarting redis...');
    execFileSync('docker', ['start', REDIS_CONTAINER], { encoding: 'utf8' });
    check('redis back up', await waitRedisUp());

    const locsAfter = await api('GET', `/api/devices/${deviceId}/locations?limit=5`, null, adminToken2);
    check('locations intact after restore (L1+L2)', locsAfter.status === 200
      && (locsAfter.body.locations || []).some((l) => Math.abs(l.latitude - -1.3) < 1e-9)
      && (locsAfter.body.locations || []).some((l) => Math.abs(l.latitude - -1.29) < 1e-9),
      `status=${locsAfter.status} count=${(locsAfter.body.locations || []).length}`);

    const pingAfter = await api('POST', `/api/devices/${deviceId}/command`, { cmd: 'ping', timeoutMs: 20000 }, adminToken2);
    check('device ping after restore', pingAfter.status === 200 && pingAfter.body?.ok === true);

    // Cache repopulates after recovery (poll up to ~35s for reconnect cooldown).
    let repopulated = false;
    for (let i = 0; i < 35 && !repopulated; i += 1) {
      await api('GET', '/api/auth/me', null, adminToken2);
      try {
        const keys = redisCli(['keys', '*']);
        repopulated = keys.includes(`phonelink:user:${adminId}`);
      } catch { /* retry */ }
      if (!repopulated) await sleep(1000);
    }
    check('cache repopulates after redis recovery', repopulated);

    console.log(failures === 0 ? '[failover] ALL CHECKS PASSED' : `[failover] ${failures} CHECK(S) FAILED`);
  } catch (err) {
    failures += 1;
    console.error('[failover] FAILED:', err);
    console.error('server log tail:', serverLog.slice(-2000));
  } finally {
    try { deviceWs?.close(); } catch { /* ignore */ }
    try { server.kill('SIGINT'); } catch { /* ignore */ }
    await sleep(800);
    try { server.kill('SIGKILL'); } catch { /* ignore */ }
  }
  process.exit(failures === 0 ? 0 : 1);
}

main();
