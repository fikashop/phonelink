'use strict';

// Load / capacity test for the PhoneLink relay.
//
// Spawns its own relay instance (PostgreSQL + Redis via env), seeds
// LOAD_USERS admins and LOAD_DEVICES_PER_USER devices each, connects fake
// device WebSockets that auto-reply to commands, then measures:
//   1. connection ramp (devices + admin sockets, server RSS)
//   2. concurrent read load (devices/apps/deployments/auth-me mix)
//   3. concurrent device-command load (ping round-trips)
//
// Usage:
//   PHONELINK_DATABASE_URL=postgresql://postgres:testpass@127.0.0.1:55432/phonelink_load \
//   PHONELINK_REDIS_URL=redis://127.0.0.1:56379/15 \
//   node backend/scripts/load-test.js
//
// Tunables (env): LOAD_PORT, LOAD_USERS, LOAD_DEVICES_PER_USER,
// LOAD_READ_REQUESTS, LOAD_CMD_REQUESTS.

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const { Client } = require('pg');
const { WebSocket } = require('ws');
const { hashToken } = require('../src/auth/jwt');

const PORT = Number(process.env.LOAD_PORT) || 17890;
const HOST = `127.0.0.1:${PORT}`;
const USERS = Number(process.env.LOAD_USERS) || 20;
const DEVICES_PER_USER = Number(process.env.LOAD_DEVICES_PER_USER) || 25;
const READ_REQUESTS = Number(process.env.LOAD_READ_REQUESTS) || 1000;
const CMD_REQUESTS = Number(process.env.LOAD_CMD_REQUESTS) || 300;
const DATABASE_URL = process.env.PHONELINK_DATABASE_URL || 'postgresql://postgres:testpass@127.0.0.1:55432/phonelink_load';
const REDIS_URL = process.env.PHONELINK_REDIS_URL || 'redis://127.0.0.1:56379/15';

const agent = new http.Agent({ keepAlive: true, maxSockets: Infinity });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function request(method, pathname, body = null, token = '') {
  return new Promise((resolve) => {
    const payload = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);
    const started = Date.now();
    const req = http.request({ host: '127.0.0.1', port: PORT, path: pathname, method, headers, agent, timeout: 20000 }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let parsed = data;
        try { parsed = JSON.parse(data); } catch { /* keep raw */ }
        resolve({ status: res.statusCode, body: parsed, ms: Date.now() - started });
      });
    });
    req.on('timeout', () => req.destroy(new Error('request timeout')));
    req.on('error', (err) => resolve({ status: 0, body: { error: err.message }, ms: Date.now() - started }));
    if (payload) req.write(payload);
    req.end();
  });
}

async function runPool({ total, concurrency, task }) {
  const latencies = [];
  const statuses = {};
  let errors = 0;
  let next = 0;
  async function worker() {
    for (;;) {
      const i = next;
      next += 1;
      if (i >= total) return;
      const r = await task(i);
      const ms = typeof r.ms === 'number' ? r.ms : 0;
      latencies.push(ms);
      const key = String(r.status || 0);
      statuses[key] = (statuses[key] || 0) + 1;
      if (!r.status || r.status >= 400) errors += 1;
    }
  }
  const started = Date.now();
  await Promise.all(Array.from({ length: concurrency }, worker));
  const elapsed = (Date.now() - started) / 1000;
  latencies.sort((a, b) => a - b);
  const pick = (p) => latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))] ?? 0;
  return {
    total,
    concurrency,
    elapsedSec: +elapsed.toFixed(2),
    rps: +(total / elapsed).toFixed(1),
    errors,
    statuses,
    p50ms: pick(0.5),
    p95ms: pick(0.95),
    p99ms: pick(0.99),
    maxMs: latencies[latencies.length - 1] || 0,
  };
}

function serverRssMb(pid) {
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const m = status.match(/VmRSS:\s*(\d+)\s*kB/);
    return m ? +(Number(m[1]) / 1024).toFixed(1) : null;
  } catch {
    return null;
  }
}

function connectFakeDevice(entry) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://${HOST}/ws/device?token=${encodeURIComponent(entry.token)}`);
    const timer = setTimeout(() => resolve({ entry, ws, ok: false }), 15000);
    ws.on('open', () => {
      ws.send(JSON.stringify({
        t: 'hello',
        device: { name: entry.alias, model: 'SM-LOAD', brand: 'samsung', os: 'android', osVersion: '14', sdk: 34 },
        ip: '10.0.0.1',
        battery: { level: 80, charging: false },
        grants: { admin: true, deviceOwner: true, storage: true, accessibility: true, location: true },
        network: {},
      }));
      clearTimeout(timer);
      resolve({ entry, ws, ok: true });
    });
    ws.on('error', () => { clearTimeout(timer); resolve({ entry, ws, ok: false }); });
    ws.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (msg.t !== 'cmd') return;
      let replyData = { result: 'ok' };
      if (msg.cmd === 'ping') replyData = { pong: Date.now() };
      else if (msg.cmd === 'app_inventory') replyData = { apps: [] };
      else if (msg.cmd === 'screen_status') replyData = { running: false, width: 720, height: 1280, fps: 8, quality: 70 };
      else if (msg.cmd === 'dpc_status') replyData = { deviceOwner: true, admin: true, provisioned: true, accessibilityPermitted: true };
      ws.send(JSON.stringify({ t: 'res', id: msg.id, cmd: msg.cmd, ok: true, data: replyData }));
    });
  });
}

async function main() {
  const serverEnv = {
    ...process.env,
    PHONELINK_DATABASE_URL: DATABASE_URL,
    PHONELINK_REDIS_URL: REDIS_URL,
    PHONELINK_TOP_ADMIN_PASSWORD: 'LoadTestPass123!',
    PHONELINK_DB_PATH: '/tmp/opencode/load-test.db',
    PHONELINK_APK_DIR: '/tmp/opencode/load-test-apk',
    PHONELINK_RATE_LIMIT_LOGIN: '1000000',
    PHONELINK_RATE_LIMIT_PAIRING: '1000000',
    PHONELINK_RATE_LIMIT_COMMAND: '1000000',
    PHONELINK_RATE_LIMIT_CONTACT: '1000000',
  };
  const server = spawn('node', [path.join(__dirname, '..', 'server.js'), String(PORT)], {
    cwd: path.join(__dirname, '..'),
    env: serverEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', (d) => { serverLog += d; });
  server.stderr.on('data', (d) => { serverLog += d; });

  const report = { config: { users: USERS, devicesPerUser: DEVICES_PER_USER, totalDevices: USERS * DEVICES_PER_USER } };
  const deviceSockets = [];
  const adminSockets = [];

  try {
    // Wait for the relay.
    let up = false;
    for (let i = 0; i < 60 && !up; i += 1) {
      const r = await request('GET', '/api/info').catch(() => ({ status: 0 }));
      up = r.status === 200;
      if (!up) await sleep(500);
    }
    if (!up) throw new Error(`server did not start.\n${serverLog.slice(-2000)}`);
    console.log(`[load] server up on port ${PORT} (pid ${server.pid})`);

    // Seed admins via the real register endpoint.
    const admins = [];
    for (let i = 0; i < USERS; i += 1) {
      const r = await request('POST', '/api/auth/register', {
        email: `load${i}@example.com`, name: `Load ${i}`, password: 'password123',
      });
      if (r.status !== 201) throw new Error(`register ${i} failed: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
      admins.push({ id: r.body.user.id, token: r.body.token, email: `load${i}@example.com` });
    }
    console.log(`[load] seeded ${admins.length} admins`);

    // Seed devices directly in Postgres (token hashes match gateway auth).
    const pg = new Client({ connectionString: DATABASE_URL });
    await pg.connect();
    const now = Date.now();
    const deviceEntries = [];
    const values = [];
    const params = [];
    let row = 0;
    for (let a = 0; a < admins.length; a += 1) {
      for (let d = 0; d < DEVICES_PER_USER; d += 1) {
        const serial = a * DEVICES_PER_USER + d;
        const id = crypto.randomUUID();
        const rawToken = `load-dev-${serial}-${crypto.randomBytes(8).toString('hex')}`;
        deviceEntries.push({ id, adminId: admins[a].id, adminIndex: a, alias: `LoadPhone-${serial}`, token: rawToken });
        const base = row * 10;
        params.push(id, admins[a].id, `LoadPhone-${serial}`, 'SM-LOAD', 'samsung', 'android', '14', 34, hashToken(rawToken), now - serial * 1000);
        values.push(`($${base + 1},$${base + 2},$${base + 3},'SM-LOAD','SM-LOAD','samsung','android','14',34,$${base + 4},'{}',0,$${base + 5})`);
        // rebuild param list shape below instead (simpler: collect rows)
        row += 1;
      }
    }
    // Simpler row-by-row insert in one transaction (500 rows is fast).
    await pg.query('BEGIN');
    try {
      for (const e of deviceEntries) {
        await pg.query(
          `INSERT INTO devices (id, admin_id, alias, name, model, brand, os, os_version, sdk, token_hash, grants_json, is_online, paired_at)
           VALUES ($1,$2,$3,$3,'SM-LOAD','samsung','android','14',34,$4,'{}',0,$5)`,
          [e.id, e.adminId, e.alias, hashToken(e.token), now],
        );
      }
      await pg.query(
        `INSERT INTO device_locations (device_id, latitude, longitude, accuracy, source, maps_open, maps_embed, recorded_at)
         SELECT d.id, -1.29, 36.82, 10, 'live', 'o', 'e', (EXTRACT(EPOCH FROM now())*1000)::bigint - g*60000
         FROM devices d CROSS JOIN generate_series(1,5) g`,
      );
      // One platform app with several versions so /api/apps does real work.
      const appId = crypto.randomUUID();
      await pg.query(
        `INSERT INTO apps (id, package_name, name, owner_user_id, visibility, created_by, created_at, updated_at)
         VALUES ($1,'com.example.loadapp','LoadApp',$2,'platform',$2,$3,$3)`,
        [appId, admins[0].id, now],
      );
      for (let v = 1; v <= 10; v += 1) {
        await pg.query(
          `INSERT INTO app_versions (id, app_id, version_code, version_name, min_sdk, file_name, sha256, size_bytes, release_notes, uploaded_by, created_at)
           VALUES ($1,$2,$3,$4,26,$5,$6,1024,'',$8,$7)`,
          [crypto.randomUUID(), appId, v, `1.0.${v}`, 'load.apk', crypto.randomBytes(32).toString('hex'), now, admins[0].id],
        );
      }
      await pg.query('COMMIT');
    } catch (err) {
      await pg.query('ROLLBACK');
      throw err;
    }
    await pg.end();
    console.log(`[load] seeded ${deviceEntries.length} devices + locations + app`);

    // Phase 1: connection ramp (devices in batches, then admin sockets).
    const ramp = [];
    const BATCH = 100;
    for (let start = 0; start < deviceEntries.length; start += BATCH) {
      const slice = deviceEntries.slice(start, start + BATCH);
      const t0 = Date.now();
      const results = await Promise.all(slice.map(connectFakeDevice));
      const ok = results.filter((r) => r.ok).length;
      for (const r of results) if (r.ws && r.ws.readyState === WebSocket.OPEN) deviceSockets.push(r.ws);
      ramp.push({
        connected: deviceSockets.length,
        batchOk: ok,
        batchMs: Date.now() - t0,
        rssMb: serverRssMb(server.pid),
      });
      console.log(`[load] devices connected: ${deviceSockets.length}/${deviceEntries.length} rss=${serverRssMb(server.pid)}MB`);
    }
    report.connectionRamp = ramp;
    await sleep(1500);

    const adminConnectStart = Date.now();
    let adminOk = 0;
    for (const admin of admins) {
      const ws = new WebSocket(`ws://${HOST}/ws/admin?token=${encodeURIComponent(admin.token)}`);
      const opened = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 10000);
        ws.on('open', () => { clearTimeout(timer); resolve(true); });
        ws.on('error', () => { clearTimeout(timer); resolve(false); });
      });
      if (opened) { adminOk += 1; adminSockets.push(ws); }
    }
    report.adminSockets = { attempted: admins.length, connected: adminOk, ms: Date.now() - adminConnectStart, rssMb: serverRssMb(server.pid) };
    console.log(`[load] admin sockets: ${adminOk}/${admins.length} rss=${serverRssMb(server.pid)}MB`);

    // Phase 2: concurrent read load.
    const byAdmin = admins.map((_, a) => deviceEntries.filter((d) => d.adminIndex === a));
    const readTask = async (i) => {
      const a = admins[i % admins.length];
      const slot = i % 10;
      let pathname = '/api/devices';
      if (slot >= 8) pathname = '/api/deployments';
      else if (slot >= 6) pathname = '/api/apps';
      else if (slot >= 4) pathname = '/api/auth/me';
      return request('GET', pathname, null, a.token);
    };
    report.readLoad = [];
    for (const concurrency of [10, 25, 50, 100]) {
      const r = await runPool({ total: READ_REQUESTS, concurrency, task: readTask });
      report.readLoad.push(r);
      console.log(`[load] reads c=${concurrency}: ${r.rps} req/s p50=${r.p50ms}ms p95=${r.p95ms}ms p99=${r.p99ms}ms errors=${r.errors} rss=${serverRssMb(server.pid)}MB`);
    }

    // Phase 3: concurrent device-command (ping) load.
    const cmdTask = async (i) => {
      const a = i % byAdmin.length;
      const list = byAdmin[a];
      const dev = list[(i * 7) % list.length];
      return request('POST', `/api/devices/${dev.id}/command`, { cmd: 'ping', timeoutMs: 20000 }, admins[a].token);
    };
    report.commandLoad = [];
    for (const concurrency of [10, 25, 50]) {
      const r = await runPool({ total: CMD_REQUESTS, concurrency, task: cmdTask });
      report.commandLoad.push(r);
      console.log(`[load] ping c=${concurrency}: ${r.rps} req/s p50=${r.p50ms}ms p95=${r.p95ms}ms p99=${r.p99ms}ms errors=${r.errors} rss=${serverRssMb(server.pid)}MB`);
    }

    report.finalRssMb = serverRssMb(server.pid);
    console.log('[load] RESULT_JSON_START');
    console.log(JSON.stringify(report, null, 2));
    console.log('[load] RESULT_JSON_END');
  } catch (err) {
    console.error('[load] FAILED:', err);
    console.error('[load] server log tail:', serverLog.slice(-3000));
    process.exitCode = 1;
  } finally {
    for (const ws of deviceSockets) { try { ws.close(); } catch { /* ignore */ } }
    for (const ws of adminSockets) { try { ws.close(); } catch { /* ignore */ } }
    try { agent.destroy(); } catch { /* ignore */ }
    try { server.kill('SIGINT'); } catch { /* ignore */ }
    await sleep(800);
    try { server.kill('SIGKILL'); } catch { /* ignore */ }
  }
}

main();
