'use strict';

/* Smoke test for PhoneLink v2:
 * - Seeds Top Admin stevengiki201@gmail.com
 * - Tests Admin registration, login, and role isolation
 * - Tests Client QR pairing init -> Admin scan/claim -> device token delivery
 * - Tests multi-device management, Top Admin global access, 5 final locations persistence
 * - Tests wipe password confirmation, screen frame cache + audio relay, and CLI
 */

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');
const nodeCrypto = require('crypto');
const { WebSocket } = require('ws');

const PORT = 7899;
const HOST = `127.0.0.1:${PORT}`;
const TEST_DIR = `/tmp/phonelink-smoke-${process.pid}`;
const TEST_DB = `${TEST_DIR}/test.db`;
const TEST_APK_DIR = `${TEST_DIR}/apk`;
const TEST_SIG_CHECKSUM = 'c2lndGVzdA'; // base64url("sigtest")
const TEST_SESSION = `/tmp/phonelink-smoke-session-${process.pid}.json`;
const TOP_ADMIN_EMAIL = 'stevengiki201@gmail.com';
const TOP_ADMIN_PASS = 'TopAdminSecret!2026';

let failures = 0;
function check(label, ok, extra) {
  if (ok) {
    console.log(`  ok    ${label}`);
  } else {
    failures += 1;
    console.log(`  FAIL  ${label}${extra ? ` — ${extra}` : ''}`);
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Docs guardrail: every JSON response in the published OpenAPI spec must
// carry an example, non-command examples must not invent a `cmd` field,
// and the command endpoint defaults to the neutral `ping` example.
(function checkOpenApiExamples() {
  let spec;
  try {
    spec = JSON.parse(fs.readFileSync(path.join(__dirname, '../../web-next/public/openapi.json'), 'utf8'));
  } catch (e) {
    check('openapi spec readable', false, e.message);
    return;
  }
  const missing = [];
  const strayCmd = [];
  for (const [routePath, pathItem] of Object.entries(spec.paths || {})) {
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      const op = pathItem[method];
      if (!op) continue;
      for (const [code, response] of Object.entries(op.responses || {})) {
        const json = response?.content?.['application/json'];
        if (!json) continue;
        const example = json.example ?? Object.values(json.examples || {})[0]?.value;
        if (example === undefined) missing.push(`${op.operationId} ${code}`);
        if (op.operationId !== 'sendDeviceCommand' && example && typeof example === 'object' && !Array.isArray(example) && 'cmd' in example) {
          strayCmd.push(`${op.operationId} ${code}`);
        }
      }
      void routePath;
    }
  }
  check('openapi JSON responses all carry examples', missing.length === 0, missing.slice(0, 8).join(', '));
  check('non-command openapi examples carry no cmd field', strayCmd.length === 0, strayCmd.slice(0, 8).join(', '));
  const cmdOp = Object.values(spec.paths || {}).flatMap((pi) => Object.values(pi)).find((o) => o?.operationId === 'sendDeviceCommand');
  const defaultCmd = cmdOp?.requestBody?.content?.['application/json']?.example?.cmd;
  check('command endpoint example defaults to ping', defaultCmd === 'ping', String(defaultCmd));
})();

// Docs guardrail: App Repository/deployments/inventory are implemented.
// Marketing and console copy must not describe them as disabled or absent;
// only required/blocked app policies are unsupported.
(function checkApplicationManagementCopy() {
  const root = path.join(__dirname, '../..');
  const files = [
    'web-next/src/lib/marketing.ts',
    'web-next/src/app/(marketing)/page.tsx',
    'web-next/src/app/console/apps/page.tsx',
  ];
  const forbidden = [
    'standalone APK download endpoint is currently disabled',
    'currently disabled',
    'not part of the current release',
    'download route is re-enabled in Phase 2',
    'Installed-app inventory and required/blocked app policies are not part',
  ];
  const stale = [];
  files.forEach((rel) => {
    let text = '';
    try { text = fs.readFileSync(path.join(root, rel), 'utf8'); } catch (e) { stale.push(`${rel}: unreadable (${e.message})`); return; }
    for (const phrase of forbidden) if (text.includes(phrase)) stale.push(`${rel}: ${phrase}`);
  });
  check('application-management copy has no stale disabled/current-release claims', stale.length === 0, stale.slice(0, 4).join(' | '));

  const marketing = fs.readFileSync(path.join(root, 'web-next/src/lib/marketing.ts'), 'utf8');
  const appMgmt = marketing.slice(marketing.indexOf("path: '/platform/application-management'"), marketing.indexOf("path: '/platform/device-monitoring'"));
  const requiredTerms = ['SHA-256', 'Scheduled deployments', 'installed-app inventory', 'Required-app and blocked-app enforcement policies are not currently supported'];
  const missingTerms = requiredTerms.filter((term) => !appMgmt.includes(term));
  check('application-management page describes implemented features and the unsupported boundary', missingTerms.length === 0, missingTerms.join(', '));
})();

// Mirror-proof guardrail: E2E wording must stay scoped to negotiated
// sessions, and cached-frame copy must not claim the legacy REST endpoint
// returns the E2E/H.264 cache.
(function checkMirroringCopy() {
  const root = path.join(__dirname, '../..');
  const files = [
    'web-next/src/lib/marketing.ts',
    'web-next/src/app/(marketing)/page.tsx',
    'web-next/src/app/(marketing)/security/page.tsx',
    'web-next/src/app/(marketing)/platform/remote-support/page.tsx',
  ];
  const forbidden = [
    'Latest frame on demand',
    'Request the most recent cached frame for a device through the console or the screen/latest API endpoint',
    'the latest cached frame can also be retrieved through the documented API endpoint',
    'No servers to babysit, no specialists to hire',
  ];
  const stale = [];
  files.forEach((rel) => {
    let text = '';
    try { text = fs.readFileSync(path.join(root, rel), 'utf8'); } catch (e) { stale.push(`${rel}: unreadable (${e.message})`); return; }
    for (const phrase of forbidden) if (text.includes(phrase)) stale.push(`${rel}: ${phrase}`);
  });
  check('mirroring copy has no stale cached-frame or babysitting claims', stale.length === 0, stale.slice(0, 4).join(' | '));

  const marketing = fs.readFileSync(path.join(root, 'web-next/src/lib/marketing.ts'), 'utf8');
  const remoteSupport = marketing.slice(marketing.indexOf("path: '/platform/remote-support'"), marketing.indexOf("path: '/platform/application-management'"));
  const requiredTerms = ['AES-256-GCM', 'canvas', 'legacy plaintext frame', 'operational metadata'];
  const missingTerms = requiredTerms.filter((term) => !remoteSupport.includes(term));
  check('remote-support copy states protocol, screenshot path, and boundaries', missingTerms.length === 0, missingTerms.join(', '));
})();

function api(method, pathname, body = null, token = '') {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);
    const req = http.request({ host: '127.0.0.1', port: PORT, path: pathname, method, headers }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, body: data });
        }
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function connectWs(pathname) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${HOST}${pathname}`);
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

let lastAppInstallUrl = '';

function attachFakePhone(ws, name) {
  const fakePhone = { accActive: false, accLocked: false };
  ws.send(JSON.stringify({
    t: 'hello',
    device: { name, model: name, brand: 'Google', os: 'android', osVersion: '15', sdk: 35 },
    ip: '192.168.1.99',
    battery: { level: 80, charging: false, lowPower: false },
    grants: { admin: true, deviceOwner: true, storage: true, accessibility: true, location: true },
  }));
  ws.on('message', (data) => {
    const msg = JSON.parse(data.toString());
    if (msg.t !== 'cmd') return;
    const reply = (ok, d, err) => ws.send(JSON.stringify({ t: 'res', id: msg.id, cmd: msg.cmd, ok, data: d, err }));
    switch (msg.cmd) {
      case 'ping':
        reply(true, { pong: Date.now() });
        break;
      case 'lock':
        reply(true, { result: 'locked', method: 'dpm' });
        break;
      case 'vibrate':
        reply(true, { result: 'vibrating' });
        break;
      case 'fs_write':
        reply(true, { result: 'written' });
        break;
      case 'unlock':
        reply(true, msg.args.pin === '1234'
          ? { result: 'unlocked', method: 'keypad' }
          : { result: 'failed', reason: 'could not enter the PIN on the lock screen' });
        break;
      case 'set_password_rules':
        reply(true, { result: 'applied', method: 'dpm' });
        break;
      case 'set_lock_password':
        reply(true, { result: 'updated', method: 'dpm' });
        break;
      case 'lock_password_changes':
        reply(true, { result: 'locked', passwordChangesLocked: true, method: 'device-owner-managed' });
        break;
      case 'unlock_password_changes':
        reply(true, { result: 'unlocked', passwordChangesLocked: false });
        break;
      case 'wipe_data':
        reply(true, { result: 'wiping' });
        break;
      case 'shutdown':
        reply(true, { result: 'shutdown-triggered', method: 'accessibility' });
        break;
      case 'toast':
        reply(true, { result: 'shown', durationMs: 30000 });
        break;
      case 'fs_list':
        reply(true, {
          path: '/storage/emulated/0',
          dirs: [{ name: 'Download', path: '/storage/emulated/0/Download', size: 0, modified: 1730000000000, hidden: false }],
          files: [{ name: 'note.txt', path: '/storage/emulated/0/note.txt', size: 11, modified: 1730000000000, hidden: false }],
        });
        break;
      case 'fs_stat':
        reply(true, { name: 'note.txt', path: msg.args.path, size: 11, modified: 1730000000000, isDir: false });
        break;
      case 'fs_read':
        reply(true, { total: 11, truncated: false, text: 'hello world' });
        break;
      case 'fs_chunk':
        reply(true, msg.args.start === 0
          ? { total: 11, offset: 0, size: 11, b64: Buffer.from('hello world').toString('base64') }
          : { total: 11, offset: msg.args.start, size: 0, b64: '' });
        break;
      case 'fs_chunk_bin': {
        // Binary stream frames: [kind=4 u8][headerLen u16be][header JSON][bytes]
        const start = Number(msg.args.start) || 0;
        const len = msg.args.length != null ? Number(msg.args.length) : 11;
        const payload = Buffer.from('hello world').subarray(start, Math.min(start + len, 11));
        const header = Buffer.from(JSON.stringify({
          t: 'file_chunk', id: msg.id, cmd: msg.cmd, offset: start,
          total: 11, size: payload.length, final: true,
        }));
        const frame = Buffer.alloc(3 + header.length + payload.length);
        frame[0] = 4;
        frame.writeUInt16BE(header.length, 1);
        header.copy(frame, 3);
        payload.copy(frame, 3 + header.length);
        ws.send(frame, { binary: true });
        break;
      }
      case 'locate':
        reply(true, {
          latitude: -1.2921,
          longitude: 36.8219,
          accuracy: 8,
          altitude: 1660,
          speed: null,
          heading: null,
          timestamp: Date.now(),
          capturedAt: Date.now(),
          source: 'live',
        });
        break;
      case 'app_inventory':
        reply(true, {
          apps: [
            { packageName: 'com.example.capture', label: 'Capture App', versionName: '1.2.0', versionCode: 7, system: false, enabled: true, firstInstallTime: 1730000000000, lastUpdateTime: 1730000000000 },
            { packageName: 'com.android.settings', label: 'Settings', versionName: '15', versionCode: 35, system: true, enabled: true, firstInstallTime: 1730000000000, lastUpdateTime: 1730000000000 },
          ],
          count: 2,
          reportedAt: Date.now(),
          deviceOwner: true,
        });
        break;
      case 'app_install': {
        const installPkg = msg.args?.packageName || '';
        lastAppInstallUrl = msg.args?.url || '';
        ws.send(JSON.stringify({ t: 'app_status', id: msg.id, cmd: msg.cmd, status: 'downloading', progress: 50, packageName: installPkg }));
        ws.send(JSON.stringify({ t: 'app_status', id: msg.id, cmd: msg.cmd, status: 'installing', packageName: installPkg }));
        reply(true, { result: 'installed', packageName: installPkg, versionCode: msg.args?.versionCode || 0 });
        break;
      }
      case 'open_app':
        reply(true, { result: 'opened', packageName: msg.args?.packageName || '' });
        break;
      case 'app_uninstall':
        reply(true, { result: 'uninstalled', packageName: msg.args?.packageName || '' });
        break;
      case 'screen_start':
        reply(true, { running: true, width: 720, fps: 8, quality: 70 });
        break;
      case 'screen_status':
        reply(true, { running: true, width: 360, height: 640, screenWidth: 1080, screenHeight: 2400, fps: 8, quality: 70, accessibility: true });
        break;
      case 'tap':
        reply(true, { ok: true });
        break;
      case 'system':
        reply(true, {
          manufacturer: 'Google',
          model: name,
          androidVersion: '15',
          sdk: 35,
          uptimeMs: 3600000,
          ramTotal: 8 * 1024 ** 3,
          ramAvail: 3 * 1024 ** 3,
          storage: { internalTotal: 128 * 1024 ** 3, internalFree: 64 * 1024 ** 3, sharedTotal: 128 * 1024 ** 3, sharedFree: 64 * 1024 ** 3 },
          display: { width: 1080, height: 2400, density: 2.75, densityDpi: 420, refreshRate: 120 },
        });
        break;
      case 'dpc_provision_command':
        reply(true, { command: 'adb shell dpm set-device-owner com.phonelink.app/expo.modules.phonelink.PhoneLinkReceiver' });
        break;
      case 'screen_keyframe':
        reply(true, { result: 'keyframe-requested', running: true });
        break;
      case 'accessibility_on':
        fakePhone.accActive = true;
        reply(true, { result: 'on', enabled: true, active: true, wroteSetting: true, deviceOwner: true, locked: fakePhone.accLocked });
        break;
      case 'accessibility_off':
        fakePhone.accActive = false;
        reply(true, { result: 'off', enabled: false, active: false, wroteSetting: true, deviceOwner: true, locked: fakePhone.accLocked });
        break;
      case 'dpc_permit_accessibility': {
        const act = msg.args.action || (msg.args.enable === false ? 'allow' : 'block');
        fakePhone.accLocked = act === 'block';
        reply(true, { result: 'updated', enabled: act === 'block', locked: fakePhone.accLocked, active: fakePhone.accActive });
        break;
      }
      case 'dpc_accessibility_status':
        reply(true, {
          permitted: fakePhone.accLocked ? ['com.phonelink.app'] : [],
          locked: fakePhone.accLocked,
          enabled: fakePhone.accActive,
          active: fakePhone.accActive,
          deviceOwner: true,
        });
        break;
      default:
        reply(false, null, 'unsupported in mock');
    }
  });
}

async function main() {
  // Stub web console upstream to verify PHONELINK_WEB_PROXY wiring.
  const webStub = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(`proxied-console:${req.url}`);
  });
  await new Promise((resolve) => webStub.listen(0, '127.0.0.1', resolve));
  const webStubPort = webStub.address().port;

  console.log('starting v2 server...');
  const server = spawn('node', [path.join(__dirname, '..', 'server.js'), String(PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PHONELINK_DB_PATH: TEST_DB,
      PHONELINK_TOP_ADMIN_PASSWORD: TOP_ADMIN_PASS,
      PHONELINK_APK_DIR: TEST_APK_DIR,
      PHONELINK_APK_PATH: `${TEST_DIR}/no-such-build.apk`,
      PHONELINK_APK_SIGNATURE_CHECKSUM: TEST_SIG_CHECKSUM,
      PHONELINK_APK_DIR_MAX_BYTES: '4096',
      PHONELINK_WEB_PROXY: `http://127.0.0.1:${webStubPort}`,
    },
  });
  server.stdout.on('data', (d) => process.stdout.write(`[server] ${d}`));
  server.stderr.on('data', (d) => process.stdout.write(`[server] ${d}`));

  try {
    let info;
    for (let i = 0; i < 40; i += 1) {
      await wait(200);
      try {
        const res = await api('GET', '/api/info');
        if (res.status === 200) {
          info = res.body;
          break;
        }
      } catch {
        // waiting
      }
    }
    check('/api/info responds v2', info?.version === 2 && info?.topAdminEmail === TOP_ADMIN_EMAIL);

    // Web console proxy: page requests go to the Next.js upstream, API stays local.
    const proxied = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: PORT, path: '/dashboard' }, (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => resolve({ status: res.statusCode, body }));
      }).on('error', reject);
    });
    check('web console proxy serves page requests', proxied.status === 200 && proxied.body.includes('proxied-console:/dashboard'), proxied.body?.slice(0, 80));

    // 1. Top Admin login
    const topLogin = await api('POST', '/api/auth/login', { email: TOP_ADMIN_EMAIL, password: TOP_ADMIN_PASS });
    check('top admin stevengiki201@gmail.com signs in', topLogin.status === 200 && topLogin.body?.user?.role === 'top_admin');
    const topToken = topLogin.body.token;

    // 2. Register Admin 1 & Admin 2 (cannot register top admin email)
    const reservedAttempt = await api('POST', '/api/auth/register', { email: TOP_ADMIN_EMAIL, password: 'Password123' });
    check('reserved top admin email blocked from public registration', reservedAttempt.status === 403);

    const reg1 = await api('POST', '/api/auth/register', { email: 'admin1@example.com', name: 'Admin One', password: 'Password123' });
    check('admin 1 registers', reg1.status === 201 && reg1.body?.user?.role === 'admin');
    const admin1Token = reg1.body.token;

    const reg2 = await api('POST', '/api/auth/register', { email: 'admin2@example.com', name: 'Admin Two', password: 'Password123' });
    check('admin 2 registers', reg2.status === 201 && reg2.body?.user?.role === 'admin');
    const admin2Token = reg2.body.token;

    // 3. Client 1 & Client 2 QR pairing init -> Admin 1 scans & claims both
    const pair1 = await api('POST', '/api/pairing/init', { deviceMeta: { model: 'Pixel 9 Client-1', brand: 'Google', osVersion: '15' } });
    check('client 1 pairing init generates QR', pair1.status === 201 && pair1.body?.qr?.startsWith('data:image/png'));

    const pair1Ws = await connectWs(`/ws/pairing?pairingId=${encodeURIComponent(pair1.body.pairingId)}&token=${encodeURIComponent(pair1.body.pairingToken)}`);
    const paired1Promise = new Promise((resolve) => {
      pair1Ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.t === 'paired') resolve(msg);
      });
    });

    const claim1 = await api('POST', '/api/pairing/claim', { pairingToken: pair1.body.pairingToken, alias: 'Phone Alpha' }, admin1Token);
    check('admin 1 claims client 1 QR', claim1.status === 200 && claim1.body?.device?.alias === 'Phone Alpha');

    const paired1 = await paired1Promise;
    check('client 1 receives deviceToken via pairing WS', Boolean(paired1.deviceToken) && paired1.adminEmail === 'admin1@example.com');
    pair1Ws.close();

    // Client 2 via status poll
    const pair2 = await api('POST', '/api/pairing/init', { deviceMeta: { model: 'Galaxy S24 Client-2', brand: 'Samsung', osVersion: '14' } });
    const claim2 = await api('POST', '/api/pairing/claim', { pairingToken: pair2.body.pairingToken, alias: 'Phone Beta' }, admin1Token);
    check('admin 1 claims second phone (multi-phone)', claim2.status === 200);
    const poll2 = await api('GET', `/api/pairing/status/${encodeURIComponent(pair2.body.pairingId)}?token=${encodeURIComponent(pair2.body.pairingToken)}`);
    check('client 2 picks up deviceToken via status poll', poll2.body?.status === 'claimed' && Boolean(poll2.body?.deviceToken));

    // Client 3 via Admin-generated QR invite -> Client scans QR & accepts
    const adminInvite = await api('POST', '/api/pairing/admin-invite', { alias: 'Phone Gamma' }, admin1Token);
    check('admin 1 generates invite QR code', adminInvite.status === 201 && adminInvite.body?.qr?.startsWith('data:image/png'));
    const acceptInvite = await api('POST', '/api/pairing/accept-invite', {
      inviteToken: adminInvite.body.inviteToken,
      deviceMeta: { model: 'OnePlus Client-3', brand: 'OnePlus', osVersion: '15' },
    });
    check('client 3 accepts admin invite QR', acceptInvite.status === 200 && Boolean(acceptInvite.body?.deviceToken) && acceptInvite.body?.device?.alias === 'Phone Gamma');
    const inviteStatus = await api('GET', `/api/pairing/admin-invite/${encodeURIComponent(adminInvite.body.inviteId)}`, null, admin1Token);
    check('admin invite reports claimed with deviceId', inviteStatus.status === 200 && inviteStatus.body?.status === 'claimed' && inviteStatus.body?.deviceId === acceptInvite.body?.deviceId);
    // Clean up Client 3 device so count checks remain 2 or update expected counts cleanly
    await api('DELETE', `/api/devices/${encodeURIComponent(acceptInvite.body.deviceId)}`, null, admin1Token);

    // 4. Connect both clients & connect Admin 1 + Top Admin sockets
    const phone1Ws = await connectWs(`/ws/device?token=${encodeURIComponent(paired1.deviceToken)}`);
    attachFakePhone(phone1Ws, 'Pixel 9 Client-1');

    const phone2Ws = await connectWs(`/ws/device?token=${encodeURIComponent(poll2.body.deviceToken)}`);
    attachFakePhone(phone2Ws, 'Galaxy S24 Client-2');

    const admin1Ws = await connectWs(`/ws/admin?token=${encodeURIComponent(admin1Token)}`);
    const topWs = await connectWs(`/ws/admin?token=${encodeURIComponent(topToken)}`);
    const admin1Msgs = [];
    const admin1BinMsgs = [];
    const topMsgs = [];
    admin1Ws.on('message', (d, isBinary) => {
      if (isBinary) { admin1BinMsgs.push(Buffer.from(d)); return; }
      try { admin1Msgs.push(JSON.parse(d.toString())); } catch { /* ignore */ }
    });
    topWs.on('message', (d, isBinary) => {
      if (isBinary) return; // subscribed via hello; binary frames are not JSON
      try { topMsgs.push(JSON.parse(d.toString())); } catch { /* ignore */ }
    });

    await wait(300);

    // 4b. Fast control path: admin WS {t:'control'} reaches the device
    // socket directly (negative id), with no command-log row.
    const fastReceived = [];
    phone1Ws.on('message', (d) => {
      try {
        const m = JSON.parse(d.toString());
        if (m.t === 'cmd') fastReceived.push(m);
      } catch { /* ignore */ }
    });
    const auditBefore = await api('GET', '/api/top-admin/audit?limit=500', null, topToken);
    admin1Ws.send(JSON.stringify({ t: 'control', deviceId: claim1.body.device.id, cmd: 'tap', args: { x: 0.5, y: 0.5, normalized: true } }));
    await wait(600);
    const auditAfter = await api('GET', '/api/top-admin/audit?limit=500', null, topToken);
    check('fast control tap reaches device with negative id', fastReceived.some((m) => m.cmd === 'tap' && typeof m.id === 'number' && m.id < 0), JSON.stringify(fastReceived));
    check('fast control writes no command log', (auditAfter.body?.audit || []).length === (auditBefore.body?.audit || []).length);

    // 5. Isolation checks
    const admin2Devices = await api('GET', '/api/devices', null, admin2Token);
    check('admin 2 sees 0 devices (tenant isolation)', admin2Devices.body?.devices?.length === 0);

    const forbiddenCmd = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'lock' }, admin2Token);
    check('admin 2 forbidden from commanding admin 1 phone', forbiddenCmd.status === 403);

    const admin1Devices = await api('GET', '/api/devices', null, admin1Token);
    check('admin 1 sees both managed phones', admin1Devices.body?.devices?.length === 2);

    const topAllDevices = await api('GET', '/api/top-admin/devices', null, topToken);
    check('top admin sees all devices on server', topAllDevices.body?.devices?.length === 2);

    // Regression: a transient/duplicate device socket closing must not mark a
    // still-connected phone offline (reconnect races used to flap the status).
    const dupPhoneWs = await connectWs(`/ws/device?token=${encodeURIComponent(paired1.deviceToken)}`);
    attachFakePhone(dupPhoneWs, 'Pixel 9 Client-1');
    await wait(200);
    dupPhoneWs.close();
    await wait(4500);
    const afterDupDevices = await api('GET', '/api/devices', null, admin1Token);
    const alphaAfterDup = afterDupDevices.body?.devices?.find((d) => d.id === claim1.body.device.id);
    check('phone stays online after duplicate socket closes', alphaAfterDup?.isOnline === true);
    const pingAfterDup = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'ping', timeoutMs: 5000 }, admin1Token);
    check('commands still reach phone after duplicate socket closes', pingAfterDup.status === 200 && pingAfterDup.body?.ok === true);

    // Binary file streaming: kind=4 frames are relayed to the admin socket
    // with the header id rewritten to the client's command id.
    const fcFramesBefore = admin1BinMsgs.length;
    admin1Ws.send(JSON.stringify({ t: 'cmd', id: 424242, deviceId: claim1.body.device.id, cmd: 'fs_chunk_bin', args: { path: '/storage/emulated/0/note.txt', start: 0, length: 11 }, timeoutMs: 5000 }));
    await wait(800);
    const fcFrame = admin1BinMsgs.slice(fcFramesBefore).find((f) => {
      if (f.length < 3 || f[0] !== 4) return false;
      try { return JSON.parse(f.subarray(3, 3 + f.readUInt16BE(1)).toString()).id === 424242; } catch { return false; }
    });
    const fcPayload = fcFrame ? fcFrame.subarray(3 + fcFrame.readUInt16BE(1)).toString() : '';
    const fcHeader = fcFrame ? JSON.parse(fcFrame.subarray(3, 3 + fcFrame.readUInt16BE(1)).toString()) : {};
    check('fs_chunk_bin binary frame relayed to admin', fcPayload === 'hello world' && fcHeader.final === true && fcHeader.total === 11, fcPayload);

    // 6. Commands from Admin 1 & Top Admin
    const lockRes = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'lock' }, admin1Token);
    check('admin 1 locks phone 1', lockRes.status === 200 && lockRes.body?.data?.result === 'locked');

    const unlockRes = await api('POST', `/api/devices/${claim1.body.device.id}/command`, {
      cmd: 'unlock',
      args: { pin: '1234' },
    }, admin1Token);
    check('admin 1 unlocks phone 1 with PIN', unlockRes.status === 200 && unlockRes.body?.data?.result === 'unlocked');

    const rulesRes = await api('POST', `/api/devices/${claim1.body.device.id}/command`, {
      cmd: 'set_password_rules',
      args: { minLength: 6, pinOnly: true, quality: 'numeric' },
    }, topToken);
    check('top admin sets password rules on any device', rulesRes.status === 200);

    const freezeRes = await api('POST', `/api/devices/${claim1.body.device.id}/command`, {
      cmd: 'lock_password_changes',
      args: { minLength: 6, pinOnly: true },
    }, topToken);
    check('lock_password_changes freezes password changes', freezeRes.status === 200 && freezeRes.body?.data?.passwordChangesLocked === true);
    const frozenDevice = await api('GET', `/api/devices/${claim1.body.device.id}`, null, admin1Token);
    check('policy records the password freeze', frozenDevice.body?.policy?.passwordLocked === true);

    const unfreezeRes = await api('POST', `/api/devices/${claim1.body.device.id}/command`, {
      cmd: 'unlock_password_changes',
    }, topToken);
    check('unlock_password_changes releases the freeze', unfreezeRes.status === 200 && unfreezeRes.body?.data?.passwordChangesLocked === false);
    const unfrozenDevice = await api('GET', `/api/devices/${claim1.body.device.id}`, null, admin1Token);
    check('policy clears the password freeze', unfrozenDevice.body?.policy?.passwordLocked === false);

    const shutdownRes = await api('POST', `/api/devices/${claim2.body.device.id}/command`, { cmd: 'shutdown' }, topToken);
    check('top admin triggers shutdown on phone 2', shutdownRes.status === 200);

    // 7. Wipe password protection
    const wipeNoPass = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'wipe_data' }, admin1Token);
    check('wipe_data rejected without admin password confirmation', wipeNoPass.status === 403);

    const wipeWithPass = await api('POST', `/api/devices/${claim1.body.device.id}/command`, {
      cmd: 'wipe_data',
      confirmPassword: 'Password123',
    }, admin1Token);
    check('wipe_data succeeds with admin password confirmation', wipeWithPass.status === 200);

    // 8. Location history: push 7 locations -> verify 5 final locations returned
    for (let i = 1; i <= 7; i += 1) {
      phone1Ws.send(JSON.stringify({
        t: 'location',
        latitude: -1.29 + i * 0.001,
        longitude: 36.82 + i * 0.001,
        accuracy: 10,
        source: 'background',
        recordedAt: 1730000000000 + i * 1000,
      }));
    }
    await wait(250);
    const locsRes = await api('GET', `/api/devices/${claim1.body.device.id}/locations?limit=5`, null, admin1Token);
    check('5 final locations stored & returned newest-first',
      locsRes.status === 200 &&
      locsRes.body?.locations?.length === 5 &&
      Math.abs(locsRes.body.locations[0].latitude - (-1.29 + 7 * 0.001)) < 1e-6);

    // 9. Per-device screen & audio relay
    admin1Ws.send(JSON.stringify({ t: 'subscribe_screen', deviceId: claim1.body.device.id }));
    await wait(100);
    const screenWs = await connectWs(`/ws/screen?token=${encodeURIComponent(paired1.deviceToken)}`);
    const screenMsgs = [];
    screenWs.on('message', (raw) => {
      try { screenMsgs.push(JSON.parse(raw.toString())); } catch { /* ignore */ }
    });
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
    screenWs.send(JSON.stringify({ t: 'frame', width: 360, height: 640, at: Date.now(), b64: jpeg.toString('base64') }));
    await wait(250);
    check('admin receives subscribed device screen frame', admin1Msgs.some((m) => m.t === 'screen_frame' && m.deviceId === claim1.body.device.id));

    // Fake phone speaks the real E2E protocol: ECDH ack + AES-GCM frame.
    // Like the fixed client, a repeat hello for the same session+peer
    // re-acks with the SAME keypair instead of rotating the epoch.
    let fakeE2e = null;
    screenWs.on('message', async (raw) => {
      let m;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.t !== 'e2e_hello') return;
      if (fakeE2e && fakeE2e.sessionId === m.sessionId && fakeE2e.peerPub === m.pub) {
        screenWs.send(JSON.stringify({
          t: 'e2e_ack', sessionId: m.sessionId, pub: fakeE2e.pubB64, enc: 'aes-gcm-p256',
        }));
        return;
      }
      try {
        const subtle = nodeCrypto.webcrypto.subtle;
        const kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
        const pubRaw = Buffer.from(await subtle.exportKey('raw', kp.publicKey));
        const peerBytes = Buffer.from(m.pub, 'base64url');
        const peer = await subtle.importKey('raw', peerBytes.buffer.slice(peerBytes.byteOffset, peerBytes.byteOffset + peerBytes.byteLength), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
        const shared = await subtle.deriveBits({ name: 'ECDH', public: peer }, kp.privateKey, 256);
        const salt = await subtle.digest('SHA-256', Buffer.from(m.sessionId, 'utf8'));
        const hkdfKey = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
        const aesKey = await subtle.deriveKey(
          { name: 'HKDF', hash: 'SHA-256', salt, info: Buffer.from('phonelink-screen-e2e-v1', 'utf8') },
          hkdfKey, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'],
        );
        const keyBytes = Buffer.from(await subtle.exportKey('raw', aesKey));
        fakeE2e = { sessionId: m.sessionId, peerPub: m.pub, pubB64: pubRaw.toString('base64url') };
        screenWs.send(JSON.stringify({
          t: 'e2e_ack', sessionId: m.sessionId, pub: fakeE2e.pubB64, enc: 'aes-gcm-p256',
        }));
        const iv = nodeCrypto.randomBytes(12);
        const cipher = nodeCrypto.createCipheriv('aes-256-gcm', keyBytes, iv);
        cipher.setAAD(Buffer.from(`frame:${m.sessionId}:0`, 'utf8'));
        const data = Buffer.concat([cipher.update(jpeg), cipher.final(), cipher.getAuthTag()]);
        screenWs.send(JSON.stringify({
          t: 'frame_enc', sessionId: m.sessionId, seq: 0, enc: 'aes-gcm-p256',
          width: 360, height: 640, at: Date.now(),
          iv: iv.toString('base64'), data: data.toString('base64'),
        }));
      } catch (e) {
        console.log(`  [fake-phone e2e error] ${e.message}`);
      }
    });

    // 9b. End-to-end encrypted stream relay (relay sees ciphertext only)
    const generatorPub = Buffer.concat([
      Buffer.from([0x04]),
      Buffer.from('6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296', 'hex'),
      Buffer.from('4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5', 'hex'),
    ]).toString('base64url');
    admin1Ws.send(JSON.stringify({
      t: 'screen_e2e_hello',
      deviceId: claim1.body.device.id,
      sessionId: 'e2e-test-session',
      pub: generatorPub,
    }));
    await wait(250);
    check('e2e hello forwarded to phone screen socket',
      screenMsgs.some((m) => m.t === 'e2e_hello' && m.sessionId === 'e2e-test-session' && m.deviceId === claim1.body.device.id));

    // The mock phone (registered above) answers hellos itself; this manual
    // ack is superseded by the mock's ack in the assertions below.
    await wait(250);
    check('admin receives e2e ack', admin1Msgs.some((m) => m.t === 'screen_e2e_ack' && m.sessionId === 'e2e-test-session'));

    const firstAckPub = admin1Msgs.find((m) => m.t === 'screen_e2e_ack')?.pub;
    admin1Ws.send(JSON.stringify({
      t: 'screen_e2e_hello',
      deviceId: claim1.body.device.id,
      sessionId: 'e2e-test-session',
      pub: generatorPub,
    }));
    await wait(250);
    const acks = admin1Msgs.filter((m) => m.t === 'screen_e2e_ack' && m.sessionId === 'e2e-test-session');
    check('duplicate hello re-acks with the same phone key (idempotent)',
      acks.length >= 2 && acks.every((a) => a.pub === firstAckPub));

    // A hello from a never-subscribed admin socket (Top Admin here) must
    // still receive the ack: hello implies subscription intent server-side.
    topWs.send(JSON.stringify({
      t: 'screen_e2e_hello',
      deviceId: claim1.body.device.id,
      sessionId: 'e2e-test-session',
      pub: generatorPub,
    }));
    await wait(300);
    check('hello implies subscription for ack delivery',
      topMsgs.some((m) => m.t === 'screen_e2e_ack' && m.sessionId === 'e2e-test-session'));

    const cipherB64 = Buffer.from('ciphertext-not-a-jpeg-0123456789').toString('base64');
    screenWs.send(JSON.stringify({
      t: 'frame_enc', sessionId: 'e2e-test-session', seq: 0, enc: 'aes-gcm-p256',
      width: 360, height: 640, at: Date.now(),
      iv: Buffer.alloc(12, 7).toString('base64'), data: cipherB64,
    }));
    await wait(250);
    const encMsgs = admin1Msgs.filter((m) => m.t === 'screen_frame_enc' && m.deviceId === claim1.body.device.id);
    check('admin receives encrypted frame ciphertext unchanged',
      encMsgs.length > 0 && encMsgs[encMsgs.length - 1].data === cipherB64 && encMsgs[encMsgs.length - 1].enc === 'aes-gcm-p256');

    const plainBefore = admin1Msgs.filter((m) => m.t === 'screen_frame' && m.deviceId === claim1.body.device.id).length;
    screenWs.send(JSON.stringify({ t: 'frame', width: 360, height: 640, at: Date.now(), b64: jpeg.toString('base64') }));
    await wait(250);
    check('plaintext frame dropped after E2E negotiation',
      admin1Msgs.filter((m) => m.t === 'screen_frame' && m.deviceId === claim1.body.device.id).length === plainBefore);

    admin1Ws.send(JSON.stringify({ t: 'screen_frame_get', id: 98765, deviceId: claim1.body.device.id }));
    await wait(250);
    const shotRes = admin1Msgs.find((m) => m.t === 'screen_frame_get' && m.id === 98765);
    check('screenshot returns encrypted latest frame',
      Boolean(shotRes?.ok && shotRes.frame?.enc === 'aes-gcm-p256' && shotRes.frame?.data === cipherB64));

    // Binary v2 framing: relay forwards the packet untouched; screenshot
    // conversion back to the JSON shape carries the same ciphertext.
    const binHeader = Buffer.from(JSON.stringify({
      sessionId: 'e2e-test-session', seq: 1, enc: 'aes-gcm-p256',
      width: 360, height: 640, at: Date.now(), iv: Buffer.alloc(12, 9).toString('base64'),
    }));
    const binPayload = Buffer.from('binary-cipher-payload-0123456789');
    const binPacket = Buffer.concat([
      Buffer.from([1, (binHeader.length >> 8) & 255, binHeader.length & 255]),
      binHeader, binPayload,
    ]);
    screenWs.send(binPacket);
    await wait(250);
    check('admin receives binary v2 frame byte-identical',
      admin1BinMsgs.some((b) => b.equals(binPacket)));

    admin1Ws.send(JSON.stringify({ t: 'screen_frame_get', id: 98766, deviceId: claim1.body.device.id }));
    await wait(250);
    const binShotRes = admin1Msgs.find((m) => m.t === 'screen_frame_get' && m.id === 98766);
    check('screenshot after binary frame returns same ciphertext',
      Boolean(binShotRes?.ok && binShotRes.frame?.data === binPayload.toString('base64') && binShotRes.frame?.seq === 1));

    // H.264 binary packets: config + access units relayed untouched and
    // never exposed as a JPEG screenshot frame.
    const mkBinPacket = (kind, header, payload) => {
      const h = Buffer.from(JSON.stringify(header));
      return Buffer.concat([Buffer.from([kind, (h.length >> 8) & 255, h.length & 255]), h, payload]);
    };
    const cfgPacket = mkBinPacket(3, {
      sessionId: 'e2e-test-session', seq: 0, enc: 'aes-gcm-p256', h264: true, config: true,
      width: 360, height: 640, iv: Buffer.alloc(12, 3).toString('base64'),
    }, Buffer.from('fake-sps-pps-config-bytes'));
    screenWs.send(cfgPacket);
    const auPacket = mkBinPacket(1, {
      sessionId: 'e2e-test-session', seq: 2, enc: 'aes-gcm-p256', h264: true, key: true,
      width: 360, height: 640, at: Date.now(), iv: Buffer.alloc(12, 4).toString('base64'),
    }, Buffer.from('fake-h264-access-unit'));
    screenWs.send(auPacket);
    await wait(250);
    check('admin receives H.264 config + access unit binary unchanged',
      admin1BinMsgs.some((b) => b.equals(cfgPacket)) && admin1BinMsgs.some((b) => b.equals(auPacket)));

    admin1Ws.send(JSON.stringify({ t: 'screen_frame_get', id: 98767, deviceId: claim1.body.device.id }));
    await wait(250);
    const h264ShotRes = admin1Msgs.find((m) => m.t === 'screen_frame_get' && m.id === 98767);
    check('screenshot refused while H.264 stream active (canvas snapshot only)',
      Boolean(h264ShotRes && !h264ShotRes.ok && /H\.264/.test(h264ShotRes.err || '')));

    // 10. Top Admin global audit log
    const auditRes = await api('GET', '/api/top-admin/audit', null, topToken);
    check('top admin audit log records commands', auditRes.status === 200 && auditRes.body?.audit?.length >= 3);
    const unlockAudit = auditRes.body?.audit?.find((entry) => entry.cmd === 'unlock');
    check('unlock PIN is redacted from the audit log', unlockAudit?.args?.pin === '[REDACTED]');

    // 10c. Developer API keys: create/list/revoke, scopes, tenant isolation,
    // blocked destructive commands, expiry, and audit attribution.
    const readKeyRes = await api('POST', '/api/api-keys', { name: 'Read only test', scope: 'read', expiresInDays: 90 }, admin1Token);
    check('admin creates read-only API key (secret shown once)',
      readKeyRes.status === 201 && String(readKeyRes.body?.key || '').startsWith('plk_')
      && readKeyRes.body?.apiKey?.status === 'active'
      && readKeyRes.body?.apiKey?.scopes?.includes('devices:read')
      && !readKeyRes.body?.apiKey?.scopes?.includes('devices:command'));
    const readKey = readKeyRes.body?.key || '';
    const readKeyId = readKeyRes.body?.apiKey?.id;

    const listKeysRes = await api('GET', '/api/api-keys', null, admin1Token);
    check('list API keys never leaks the secret or hash',
      listKeysRes.status === 200 && listKeysRes.body?.apiKeys?.some((k) => k.id === readKeyId)
      && !JSON.stringify(listKeysRes.body).includes(readKey));

    const readDevices = await api('GET', '/api/devices', null, readKey);
    check('read-only key lists only its owner devices', readDevices.status === 200 && readDevices.body?.devices?.length === 2);

    const readCmd = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'ring' }, readKey);
    check('read-only key cannot run commands', readCmd.status === 403 && readCmd.body?.ok === false);

    const keyMintByKey = await api('POST', '/api/api-keys', { name: 'Nested', scope: 'read' }, readKey);
    check('API key cannot mint other API keys', keyMintByKey.status === 403);

    const cmdKeyRes = await api('POST', '/api/api-keys', { name: 'Command test', scopes: ['devices:command'], expiresInDays: 0 }, admin1Token);
    check('command key implies read scope and never expires when days=0',
      cmdKeyRes.status === 201 && cmdKeyRes.body?.apiKey?.scopes?.includes('devices:read')
      && cmdKeyRes.body?.apiKey?.scopes?.includes('devices:command')
      && cmdKeyRes.body?.apiKey?.expiresAt === null);
    const cmdKey = cmdKeyRes.body?.key || '';
    const cmdKeyId = cmdKeyRes.body?.apiKey?.id;

    const ringRes = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'ring', timeoutMs: 5000 }, cmdKey);
    check('command key runs ring (alias vibrate)', ringRes.status === 200 && ringRes.body?.ok === true && ringRes.body?.data?.result === 'vibrating');

    const wipeByKey = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'wipe_data', confirmPassword: 'Password123' }, cmdKey);
    check('command key blocked from wipe_data even with password', wipeByKey.status === 403);

    const unlockByKey = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'unlock', args: { pin: '1234' } }, cmdKey);
    check('command key blocked from unlock', unlockByKey.status === 403);

    const fsWriteByKey = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'fs_write', args: { path: '/storage/emulated/0/x.txt', b64: 'aGk=' } }, cmdKey);
    check('command key blocked from fs_write', fsWriteByKey.status === 403);

    const setPinByKey = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'set_pin', args: { pin: '9999' } }, cmdKey);
    check('command key blocked from set_pin alias', setPinByKey.status === 403);

    const accByKey = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'accessibility_on' }, cmdKey);
    check('command key blocked from accessibility_on', accByKey.status === 403);

    const accOn = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'accessibility_on' }, admin1Token);
    check('accessibility_on turns service on without locking', accOn.status === 200 && accOn.body?.data?.active === true && accOn.body?.data?.locked === false);

    const accBlock = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'dpc_permit_accessibility', args: { action: 'block' } }, admin1Token);
    const accStatusBlocked = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'dpc_accessibility_status' }, admin1Token);
    check('accessibility block locks policy, keeps service state', accBlock.status === 200 && accStatusBlocked.body?.data?.locked === true && accStatusBlocked.body?.data?.active === true);

    const accOff = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'accessibility_off' }, admin1Token);
    check('accessibility_off turns service off, lock untouched', accOff.status === 200 && accOff.body?.data?.active === false && accOff.body?.data?.locked === true);

    const accAllow = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'dpc_permit_accessibility', args: { action: 'allow' } }, admin1Token);
    const accStatusAllowed = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'dpc_accessibility_status' }, admin1Token);
    check('accessibility allow clears lock, service stays off', accAllow.status === 200 && accStatusAllowed.body?.data?.locked === false && accStatusAllowed.body?.data?.active === false);

    const patchByKey = await api('PATCH', `/api/devices/${claim1.body.device.id}`, { alias: 'Hacked' }, cmdKey);
    check('API key cannot PATCH a device', patchByKey.status === 403);

    const deleteByKey = await api('DELETE', `/api/devices/${claim2.body.device.id}`, null, cmdKey);
    const stillThere = await api('GET', `/api/devices/${claim2.body.device.id}`, null, admin1Token);
    check('API key cannot DELETE a device (and it survives)', deleteByKey.status === 403 && stillThere.status === 200);

    const changePwByKey = await api('POST', '/api/auth/change-password', { currentPassword: 'Password123', newPassword: 'NewPassword123' }, cmdKey);
    check('API key cannot change the account password', changePwByKey.status === 403);

    const topByKey = await api('GET', '/api/top-admin/devices', null, cmdKey);
    check('API key cannot use top-admin endpoints', topByKey.status === 403);

    const admin2KeyRes = await api('POST', '/api/api-keys', { name: 'Admin2 read', scope: 'read' }, admin2Token);
    const crossTenant = await api('GET', `/api/devices/${claim1.body.device.id}`, null, admin2KeyRes.body?.key || '');
    check('admin 2 key forbidden from admin 1 device', crossTenant.status === 403);

    const topKeyRes = await api('POST', '/api/api-keys', { name: 'Top fleet read', scope: 'command' }, topToken);
    const topKeyDevices = await api('GET', '/api/devices', null, topKeyRes.body?.key || '');
    check('top admin key sees all devices', topKeyDevices.status === 200 && topKeyDevices.body?.devices?.length === 2);

    const meByKey = await api('GET', '/api/auth/me', null, cmdKey);
    check('auth/me identifies API-key principal', meByKey.status === 200 && meByKey.body?.authType === 'api_key' && meByKey.body?.apiKey?.id === cmdKeyId);

    const keyDeviceLogs = await api('GET', `/api/devices/${claim1.body.device.id}/logs?limit=20`, null, admin1Token);
    const ringLog = (keyDeviceLogs.body?.logs || []).find((log) => log.cmd === 'vibrate');
    check('API-key command is attributed in the audit log', ringLog?.actorType === 'api_key' && ringLog?.apiKeyId === cmdKeyId);

    const expiredRes = await api('POST', '/api/api-keys', { name: 'Expired', scope: 'read', expiresAt: Date.now() - 1000 }, admin1Token);
    const expiredUse = await api('GET', '/api/devices', null, expiredRes.body?.key || '');
    check('expired API key is rejected', expiredRes.status === 201 && expiredUse.status === 401);

    const tempKeyRes = await api('POST', '/api/api-keys', { name: 'To revoke', scope: 'read' }, admin1Token);
    const revokeRes = await api('DELETE', `/api/api-keys/${tempKeyRes.body?.apiKey?.id}`, null, admin1Token);
    const revokedUse = await api('GET', '/api/devices', null, tempKeyRes.body?.key || '');
    check('revoked API key is rejected', revokeRes.status === 200 && revokeRes.body?.apiKey?.status === 'revoked' && revokedUse.status === 401);

    const bogusKeyUse = await api('GET', '/api/devices', null, 'plk_deadbeef_deadbeef');
    check('bogus API key is rejected', bogusKeyUse.status === 401);

    let wsKeyRejected = false;
    try {
      const keyWs = await connectWs(`/ws/admin?token=${encodeURIComponent(cmdKey)}`);
      keyWs.close();
    } catch {
      wsKeyRejected = true;
    }
    check('API key cannot open the admin WebSocket', wsKeyRejected);

    // 10b. Login rate limiting must key on the LAST X-Forwarded-For entry
    // (appended by the trusted edge proxy); rotating spoofed leading
    // entries must not bypass it.
    let saw429 = false;
    for (let i = 0; i < 25 && !saw429; i += 1) {
      const status = await new Promise((resolve) => {
        const body = JSON.stringify({ email: 'nobody@test.dev', password: 'wrong-password' });
        const req = http.request({
          host: '127.0.0.1', port: PORT, path: '/api/auth/login', method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
            'X-Forwarded-For': `10.9.9.${i}, 203.0.113.7`,
          },
        }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
        req.on('error', () => resolve(0));
        req.write(body);
        req.end();
      });
      if (status === 429) saw429 = true;
    }
    check('login rate limit keys on last XFF entry (spoof-proof)', saw429);

    // 10c. Public contact form (enterprise site company page)
    const contactOk = await api('POST', '/api/contact', {
      name: 'Jane Evaluator',
      email: 'jane@example.com',
      subject: 'Enterprise evaluation',
      message: 'We would like to evaluate PhoneLink for our field devices.',
    });
    check('contact message accepted and stored', contactOk.status === 201 && contactOk.body?.ok === true && Boolean(contactOk.body?.id));

    const contactBadEmail = await api('POST', '/api/contact', {
      name: 'Jane Evaluator',
      email: 'not-an-email',
      message: 'We would like to evaluate PhoneLink.',
    });
    check('contact message rejects invalid email', contactBadEmail.status === 400);

    const contactShort = await api('POST', '/api/contact', {
      name: 'Jane Evaluator',
      email: 'jane@example.com',
      message: 'short',
    });
    check('contact message rejects too-short message', contactShort.status === 400);

    const contactHoneypot = await api('POST', '/api/contact', {
      name: 'Bot',
      email: 'bot@example.com',
      message: 'buy things buy things buy things',
      website: 'https://spam.example',
    });
    check('contact honeypot silently accepted without id', contactHoneypot.status === 201 && contactHoneypot.body?.id === null);

    // 10d. App repository (Phase 1): top-admin upload, library, download
    const crcTable = (() => {
      const table = new Int32Array(256);
      for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        table[n] = c;
      }
      return table;
    })();
    const crc32 = (buf) => {
      let c = 0xffffffff;
      for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    const storedZip = (entries) => {
      const chunks = [];
      const central = [];
      let offset = 0;
      for (const entry of entries) {
        const nameBuf = Buffer.from(entry.name, 'utf8');
        const crc = crc32(entry.data);
        const lh = Buffer.alloc(30);
        lh.writeUInt32LE(0x04034b50, 0);
        lh.writeUInt16LE(20, 4);
        lh.writeUInt16LE(0, 8);
        lh.writeUInt32LE(crc, 14);
        lh.writeUInt32LE(entry.data.length, 18);
        lh.writeUInt32LE(entry.data.length, 22);
        lh.writeUInt16LE(nameBuf.length, 26);
        chunks.push(lh, nameBuf, entry.data);
        const ch = Buffer.alloc(46);
        ch.writeUInt32LE(0x02014b50, 0);
        ch.writeUInt16LE(20, 4);
        ch.writeUInt16LE(20, 6);
        ch.writeUInt32LE(crc, 16);
        ch.writeUInt32LE(entry.data.length, 20);
        ch.writeUInt32LE(entry.data.length, 24);
        ch.writeUInt16LE(nameBuf.length, 28);
        ch.writeUInt32LE(offset, 42);
        central.push(ch, nameBuf);
        offset += 30 + nameBuf.length + entry.data.length;
      }
      const cd = Buffer.concat(central);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(entries.length, 8);
      eocd.writeUInt16LE(entries.length, 10);
      eocd.writeUInt32LE(cd.length, 12);
      eocd.writeUInt32LE(offset, 16);
      return Buffer.concat([...chunks, cd, eocd]);
    };
    const fakeApk = storedZip([
      { name: 'AndroidManifest.xml', data: Buffer.from('<manifest package="com.example.capture"/>') },
      { name: 'classes.dex', data: Buffer.from('dex\n035\0fake') },
    ]);
    const fakeSha = nodeCrypto.createHash('sha256').update(fakeApk).digest('hex');
    const uploadApk = (token, params, body = fakeApk) => new Promise((resolve, reject) => {
      const qs = new URLSearchParams(params).toString();
      const headers = { 'Content-Type': 'application/octet-stream', 'Content-Length': body.length };
      if (token) headers.Authorization = `Bearer ${token}`;
      const req = http.request({ host: '127.0.0.1', port: PORT, path: `/api/apps/upload?${qs}`, method: 'POST', headers }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          try { resolve({ status: res.statusCode, body: JSON.parse(text) }); }
          catch { resolve({ status: res.statusCode, body: text }); }
        });
      });
      req.on('error', reject);
      req.write(body);
      req.end();
    });
    const rawDownload = (pathname, token, headers = {}) => new Promise((resolve, reject) => {
      const h = { ...headers };
      if (token) h.Authorization = `Bearer ${token}`;
      const req = http.request({ host: '127.0.0.1', port: PORT, path: pathname, method: 'GET', headers: h }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      req.on('error', reject);
      req.end();
    });
    const appQs = { packageName: 'com.example.capture', versionName: '1.2.0', versionCode: '7', minSdk: '26', name: 'Capture App' };
    const regularUpload = await uploadApk(admin1Token, appQs);
    check('regular admin uploads into own library', regularUpload.status === 201
      && regularUpload.body?.app?.ownerEmail === 'admin1@example.com');
    const anonUpload = await uploadApk('', appQs);
    check('anonymous upload rejected', anonUpload.status === 401);
    const topUpload = await uploadApk(topToken, appQs);
    check('top admin uploads APK version', topUpload.status === 201
      && topUpload.body?.app?.packageName === 'com.example.capture'
      && topUpload.body?.version?.versionCode === 7
      && topUpload.body?.version?.sha256 === fakeSha
      && topUpload.body?.version?.sizeBytes === fakeApk.length);
    const duplicatePayload = storedZip([
      { name: 'AndroidManifest.xml', data: Buffer.from('<manifest package="com.example.capture"/>') },
      { name: 'classes.dex', data: Buffer.from('dex\n035\0fake') },
      { name: 'README.txt', data: Buffer.from('different bytes, same versionCode') },
    ]);
    const duplicateUpload = await uploadApk(topToken, appQs, duplicatePayload);
    check('duplicate versionCode rejected (versions immutable)', duplicateUpload.status === 409);
    const libList = await api('GET', '/api/apps', null, admin1Token);
    check('library is scoped to the owning account', libList.status === 200
      && (libList.body?.apps || []).some((a) => a.packageName === 'com.example.capture' && a.latestVersion?.versionCode === 7 && a.ownerEmail === 'admin1@example.com')
      && !(libList.body?.apps || []).some((a) => a.ownerEmail === TOP_ADMIN_EMAIL));
    const topLibList = await api('GET', '/api/apps', null, topToken);
    check('top admin sees all account libraries', topLibList.status === 200
      && (topLibList.body?.apps || []).some((a) => a.ownerEmail === 'admin1@example.com')
      && (topLibList.body?.apps || []).some((a) => a.ownerEmail === TOP_ADMIN_EMAIL));
    const uploadedVersionId = topUpload.body?.version?.id;
    const ownVersionId = regularUpload.body?.version?.id;
    const versionList = await api('GET', `/api/apps/${encodeURIComponent(regularUpload.body?.app?.id || '')}/versions`, null, admin1Token);
    check('app version history lists the upload', versionList.status === 200 && (versionList.body?.versions || []).length === 1);
    const foreignVersions = await api('GET', `/api/apps/${encodeURIComponent(topUpload.body?.app?.id || '')}/versions`, null, admin2Token);
    check('foreign app versions hidden (404)', foreignVersions.status === 404);
    const foreignDownload = await rawDownload(`/api/app-versions/${encodeURIComponent(uploadedVersionId || '')}/download`, admin2Token);
    check('foreign app download rejected', foreignDownload.status === 401);
    const fullDownload = await rawDownload(`/api/app-versions/${encodeURIComponent(uploadedVersionId || '')}/download`, topToken);
    check('APK download returns exact bytes with checksum header', fullDownload.status === 200
      && fullDownload.body.equals(fakeApk)
      && fullDownload.headers['x-checksum-sha256'] === fakeSha);
    const anonDownload = await rawDownload(`/api/app-versions/${encodeURIComponent(uploadedVersionId || '')}/download`, '');
    check('APK download requires authentication', anonDownload.status === 401);
    const rangeDownload = await rawDownload(`/api/app-versions/${encodeURIComponent(uploadedVersionId || '')}/download`, topToken, { Range: 'bytes=0-3' });
    check('APK download supports Range requests', rangeDownload.status === 206
      && rangeDownload.body.equals(fakeApk.subarray(0, 4))
      && String(rangeDownload.headers['content-range'] || '').startsWith('bytes 0-3/'));

    // 10d2. Publish targets: platform-wide + selected administrators
    const admin2Id = reg2.body?.user?.id;
    const sneakyUpload = await uploadApk(admin1Token, {
      packageName: 'com.example.sneaky', versionName: '1.0.0', versionCode: '1', visibility: 'platform',
    });
    check('regular admin cannot publish platform-wide', sneakyUpload.status === 403);
    const platformUpload = await uploadApk(topToken, {
      packageName: 'com.example.platform', versionName: '1.0.0', versionCode: '1', visibility: 'platform', name: 'Platform App',
    });
    check('top admin publishes platform-wide app', platformUpload.status === 201
      && platformUpload.body?.app?.visibility === 'platform');
    const platformVersionId = platformUpload.body?.version?.id;
    const admin1Lib = await api('GET', '/api/apps', null, admin1Token);
    check('platform app visible to other admins', (admin1Lib.body?.apps || []).some(
      (a) => a.packageName === 'com.example.platform' && a.visibility === 'platform'));
    const platformVersions = await api('GET', `/api/apps/${encodeURIComponent(platformUpload.body?.app?.id || '')}/versions`, null, admin2Token);
    check('platform app versions readable by other admins', platformVersions.status === 200 && (platformVersions.body?.versions || []).length === 1);
    const platformDownload = await rawDownload(`/api/app-versions/${encodeURIComponent(platformVersionId || '')}/download`, admin1Token);
    check('platform app downloadable by other admins', platformDownload.status === 200 && platformDownload.body.equals(fakeApk));
    const sharedUpload = await uploadApk(topToken, {
      packageName: 'com.example.shared', versionName: '1.0.0', versionCode: '1',
      visibility: 'shared', userIds: admin2Id, name: 'Shared App',
    });
    check('top admin publishes shared app', sharedUpload.status === 201
      && sharedUpload.body?.app?.visibility === 'shared'
      && (sharedUpload.body?.app?.sharedUserIds || []).includes(admin2Id));
    const admin2Lib = await api('GET', '/api/apps', null, admin2Token);
    check('shared app visible to selected admin', (admin2Lib.body?.apps || []).some((a) => a.packageName === 'com.example.shared'));
    const admin1LibAfterShared = await api('GET', '/api/apps', null, admin1Token);
    check('shared app hidden from unselected admins', !(admin1LibAfterShared.body?.apps || []).some((a) => a.packageName === 'com.example.shared'));
    const sharedVersionsForeign = await api('GET', `/api/apps/${encodeURIComponent(sharedUpload.body?.app?.id || '')}/versions`, null, admin1Token);
    check('shared app versions hidden from unselected admins', sharedVersionsForeign.status === 404);
    const platformDep = await api('POST', '/api/deployments', {
      action: 'install', appVersionId: platformVersionId, deviceIds: [claim1.body.device.id],
    }, admin1Token);
    await wait(700);
    const platformDepDetail = await api('GET', `/api/deployments/${encodeURIComponent(platformDep.body?.deployment?.id || '')}`, null, admin1Token);
    check('regular admin can deploy platform app to own device', platformDep.status === 201
      && platformDepDetail.body?.deployment?.status === 'completed');

    // 10d3. Device Owner QR provisioning: auth gates, published-APK payload, download
    const provAnon = await api('POST', '/api/provisioning/qr', { alias: 'QR Phone' });
    check('provisioning QR requires authentication', provAnon.status === 401);
    const provNoApk = await api('POST', '/api/provisioning/qr', { alias: 'QR Phone' }, admin1Token);
    check('provisioning QR without published APK is 409', provNoApk.status === 409);
    const provFakeApkPath = `/tmp/phonelink-smoke-prov-${process.pid}.apk`;
    const provFakeApk = Buffer.from('PK\x03\x04' + 'provisioning-agent-bytes');
    fs.writeFileSync(provFakeApkPath, provFakeApk);
    const publishOut = await new Promise((resolve) => {
      const p = spawn('node', [path.join(__dirname, '..', 'scripts', 'publish-apk.js'), provFakeApkPath], {
        cwd: path.join(__dirname, '..'),
        env: {
          ...process.env,
          PHONELINK_DB_PATH: TEST_DB,
          PHONELINK_APK_DIR: TEST_APK_DIR,
          PHONELINK_APK_SIGNATURE_CHECKSUM: TEST_SIG_CHECKSUM,
        },
      });
      let out = '';
      p.stdout.on('data', (d) => { out += d; });
      p.stderr.on('data', (d) => { out += d; });
      p.on('close', (code) => resolve({ code, out }));
    });
    check('publish-apk script publishes provisioning APK', publishOut.code === 0, publishOut.out);
    const provRes = await api('POST', '/api/provisioning/qr', {
      alias: 'QR Phone', wifiSsid: 'TestNet', wifiPassword: 'secret123',
    }, admin1Token);
    let provPayload = null;
    try { provPayload = JSON.parse(provRes.body?.qrPayload || ''); } catch { /* checked below */ }
    const expectedChecksum = nodeCrypto.createHash('sha256').update(provFakeApk).digest('base64')
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    check('provisioning QR payload is complete and checksummed', provRes.status === 201
      && provPayload?.['android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME'] === 'com.phonelink.app/expo.modules.phonelink.PhoneLinkReceiver'
      && provPayload?.['android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_CHECKSUM'] === expectedChecksum
      && provPayload?.['android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_SIGNATURE_CHECKSUM'] === TEST_SIG_CHECKSUM
      && String(provPayload?.['android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION'] || '').includes('/download/')
      && provPayload?.['android.app.extra.PROVISIONING_WIFI_SSID'] === 'TestNet'
      && Boolean(provPayload?.['android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE']?.inviteToken)
      && provPayload?.['android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE']?.serverUrl,
      `status=${provRes.status} body=${JSON.stringify(provRes.body).slice(0, 300)}`);
    const provDownload = await rawDownload(new URL(provPayload?.['android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION'] || '/download/missing.apk').pathname, '');
    check('provisioning APK downloads unauthenticated with exact bytes', provDownload.status === 200
      && provDownload.body.equals(provFakeApk));
    const adbCmdRes = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'dpc_provision_command', timeoutMs: 10000 }, admin1Token);
    check('ADB provisioning path retained alongside QR', adbCmdRes.status === 200
      && String(adbCmdRes.body?.data?.command || '').includes('dpm set-device-owner com.phonelink.app'));

    // 10e. App agent commands (Phase 2): inventory cache + install progress
    const inventoryRes = await api('POST', `/api/devices/${claim1.body.device.id}/command`, { cmd: 'app_inventory', timeoutMs: 10000 }, admin1Token);
    check('app_inventory returns installed apps', inventoryRes.status === 200 && inventoryRes.body?.ok === true
      && Array.isArray(inventoryRes.body?.data?.apps)
      && inventoryRes.body.data.apps.some((a) => a.packageName === 'com.example.capture' && a.versionCode === 7));
    const installRes = await api('POST', `/api/devices/${claim1.body.device.id}/command`, {
      cmd: 'app_install',
      args: { packageName: 'com.example.capture', versionId: uploadedVersionId, sha256: fakeSha, versionCode: 7 },
      timeoutMs: 10000,
    }, admin1Token);
    check('app_install completes with agent result', installRes.status === 200 && installRes.body?.data?.result === 'installed');
    await wait(300);
    check('admin watchers receive app_status progress', admin1Msgs.some((m) => m.t === 'app_status' && m.cmd === 'app_install' && m.status === 'downloading' && m.deviceId === claim1.body.device.id));
    const uninstallRes = await api('POST', `/api/devices/${claim1.body.device.id}/command`, {
      cmd: 'app_uninstall',
      args: { packageName: 'com.example.capture' },
      timeoutMs: 10000,
    }, admin1Token);
    check('app_uninstall completes with agent result', uninstallRes.status === 200 && uninstallRes.body?.data?.result === 'uninstalled');
    const cachedInventory = await api('GET', `/api/devices/${claim1.body.device.id}/installed-apps`, null, admin1Token);
    check('installed-apps cache persisted from inventory', cachedInventory.status === 200
      && cachedInventory.body?.available === true
      && (cachedInventory.body?.apps || []).some((a) => a.packageName === 'com.example.capture')
      && typeof cachedInventory.body?.reportedAt === 'number');
    const foreignInventory = await api('GET', `/api/devices/${claim1.body.device.id}/installed-apps`, null, admin2Token);
    check('installed-apps cache is tenant-scoped', foreignInventory.status === 403);

    // 10f. Deployment engine (Phase 3): create, dispatch, status rollup
    const foreignDep = await api('POST', '/api/deployments', {
      action: 'install', appVersionId: ownVersionId, deviceIds: [claim1.body.device.id],
    }, admin2Token);
    check('deployment of another account app/device forbidden', foreignDep.status === 403);
    const depCreate = await api('POST', '/api/deployments', {
      action: 'install', appVersionId: ownVersionId, deviceIds: [claim1.body.device.id, claim2.body.device.id],
    }, admin1Token);
    check('deployment created for owned devices', depCreate.status === 201 && depCreate.body?.deployment?.counts?.total === 2);
    const depId = depCreate.body?.deployment?.id;
    await wait(700);
    const depDetail = await api('GET', `/api/deployments/${encodeURIComponent(depId || '')}`, null, admin1Token);
    check('deployment targets installed via agent', depDetail.body?.deployment?.status === 'completed'
      && (depDetail.body?.deployment?.targets || []).every((t) => t.status === 'installed'));
    const depBadVersion = await api('POST', '/api/deployments', {
      action: 'install', appVersionId: '00000000-0000-0000-0000-000000000000', deviceIds: [claim1.body.device.id],
    }, admin1Token);
    check('deployment with unknown version rejected', depBadVersion.status === 404);
    const uninstDep = await api('POST', '/api/deployments', {
      action: 'uninstall', appId: regularUpload.body.app.id, deviceIds: [claim1.body.device.id],
    }, admin1Token);
    const uninstId = uninstDep.body?.deployment?.id;
    await wait(700);
    const uninstDetail = await api('GET', `/api/deployments/${encodeURIComponent(uninstId || '')}`, null, admin1Token);
    check('uninstall deployment completes', uninstDep.status === 201
      && uninstDetail.body?.deployment?.status === 'completed'
      && uninstDetail.body?.deployment?.targets?.[0]?.status === 'uninstalled');
    const depListForeign = await api('GET', '/api/deployments', null, admin2Token);
    check('deployment list is creator-scoped', depListForeign.status === 200
      && !(depListForeign.body?.deployments || []).some((d) => d.id === depId));
    const depRetry = await api('POST', `/api/deployments/${encodeURIComponent(depId || '')}/retry-failed`, {}, admin1Token);
    check('retry-failed on completed deployment is a no-op', depRetry.status === 200 && depRetry.body?.deployment?.status === 'completed');

    // 10g. Scheduling + storage quota + orphan sweep (Phase 5)
    const badSchedule = await api('POST', '/api/deployments', {
      action: 'install', appVersionId: ownVersionId, deviceIds: [claim1.body.device.id], scheduledAt: 'not-a-date',
    }, admin1Token);
    check('invalid scheduledAt rejected', badSchedule.status === 400);
    const schedDep = await api('POST', '/api/deployments', {
      action: 'install', appVersionId: ownVersionId, deviceIds: [claim1.body.device.id],
      scheduledAt: new Date(Date.now() + 60000).toISOString(),
    }, admin1Token);
    check('scheduled deployment created pending', schedDep.status === 201
      && schedDep.body?.deployment?.status === 'pending'
      && typeof schedDep.body?.deployment?.scheduledAt === 'number');
    await wait(600);
    const schedId = schedDep.body?.deployment?.id;
    const schedDetail = await api('GET', `/api/deployments/${encodeURIComponent(schedId || '')}`, null, admin1Token);
    check('scheduled deployment not dispatched early', schedDetail.body?.deployment?.targets?.[0]?.status === 'pending'
      && schedDetail.body?.deployment?.targets?.[0]?.attempts === 0);
    const schedCancel = await api('POST', `/api/deployments/${encodeURIComponent(schedId || '')}/cancel`, {}, admin1Token);
    check('scheduled deployment can be cancelled', schedCancel.status === 200 && schedCancel.body?.deployment?.status === 'cancelled');
    const dueDep = await api('POST', '/api/deployments', {
      action: 'install', appVersionId: ownVersionId, deviceIds: [claim1.body.device.id],
      scheduledAt: new Date(Date.now() + 1200).toISOString(),
    }, admin1Token);
    const dueId = dueDep.body?.deployment?.id;
    let dueStatus = '';
    for (let i = 0; i < 24; i += 1) {
      await wait(500);
      const d = await api('GET', `/api/deployments/${encodeURIComponent(dueId || '')}`, null, admin1Token);
      dueStatus = d.body?.deployment?.status || '';
      if (dueStatus === 'completed') break;
    }
    check('scheduled deployment dispatches when due', dueDep.status === 201 && dueStatus === 'completed');
    const libStorage = await api('GET', '/api/apps', null, admin1Token);
    check('library reports storage usage + quota', libStorage.body?.storage?.quotaBytes === 4096
      && libStorage.body?.storage?.usedBytes >= fakeApk.length);
    const quotaUpload = await uploadApk(topToken, { packageName: 'com.example.huge', versionCode: '1' }, Buffer.alloc(8192, 0x61));
    check('upload beyond storage quota rejected', quotaUpload.status === 413);
    const orphanDir = path.join(path.dirname(TEST_DB), 'apk', 'apps');
    fs.mkdirSync(orphanDir, { recursive: true });
    const orphanPath = path.join(orphanDir, `${'0'.repeat(64)}.apk`);
    fs.writeFileSync(orphanPath, Buffer.from('orphan'));
    // Sweep grace period skips blobs younger than 1h; backdate so this
    // orphan is eligible immediately.
    const orphanOld = new Date(Date.now() - 2 * 3600_000);
    fs.utimesSync(orphanPath, orphanOld, orphanOld);
    let orphanGone = false;
    for (let i = 0; i < 16; i += 1) {
      await wait(500);
      if (!fs.existsSync(orphanPath)) { orphanGone = true; break; }
    }
    check('orphan APK blobs swept by scheduler', orphanGone);

    // 10h. Recovery sweep: restart-stranded active targets expire
    const stuckDep = await api('POST', '/api/deployments', {
      action: 'install', appVersionId: ownVersionId, deviceIds: [claim1.body.device.id],
      scheduledAt: new Date(Date.now() + 60000).toISOString(),
    }, admin1Token);
    const stuckId = stuckDep.body?.deployment?.id;
    if (stuckId && process.env.PHONELINK_DATABASE_URL) {
      // PostgreSQL mode: force the stuck state directly in the test database.
      const { Client } = require('pg');
      const client = new Client({ connectionString: process.env.PHONELINK_DATABASE_URL });
      await client.connect();
      await client.query('UPDATE deployments SET scheduled_at = NULL WHERE id = $1', [stuckId]);
      await client.query("UPDATE deployment_targets SET status = 'installing', updated_at = $1 WHERE deployment_id = $2", [Date.now() - 21 * 60000, stuckId]);
      await client.end();
    } else if (stuckId) {
      const { DatabaseSync } = require('node:sqlite');
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          const db = new DatabaseSync(TEST_DB);
          db.prepare('UPDATE deployments SET scheduled_at = NULL WHERE id = ?').run(stuckId);
          db.prepare("UPDATE deployment_targets SET status = 'installing', updated_at = ? WHERE deployment_id = ?")
            .run(Date.now() - 21 * 60000, stuckId);
          db.close();
          break;
        } catch {
          await wait(300);
        }
      }
    }
    let recoveredStatus = '';
    for (let i = 0; i < 16; i += 1) {
      await wait(500);
      const d = await api('GET', `/api/deployments/${encodeURIComponent(stuckId || '')}`, null, admin1Token);
      recoveredStatus = d.body?.deployment?.status || '';
      if (recoveredStatus === 'failed') break;
    }
    check('stale active targets expire after restart gap', stuckDep.status === 201 && recoveredStatus === 'failed');

    // 10i. Scoped download tokens + session revocation on password change
    const scopedUrl = new URL(lastAppInstallUrl);
    const scopedToken = scopedUrl.searchParams.get('token') || '';
    check('deployment issued a scoped download token', Boolean(scopedToken));
    const scopedDownload = await rawDownload(`${scopedUrl.pathname}?token=${encodeURIComponent(scopedToken)}`, '');
    check('scoped download token authorizes without a session', scopedDownload.status === 200
      && scopedDownload.body.equals(fakeApk));
    const v8Upload = await uploadApk(topToken, { packageName: 'com.example.capture', versionName: '1.3.0', versionCode: '8', minSdk: '26', name: 'Capture App' }, duplicatePayload);
    const crossVersion = await rawDownload(`/api/app-versions/${encodeURIComponent(v8Upload.body?.version?.id || '')}/download?token=${encodeURIComponent(scopedToken)}`, '');
    check('scoped token is bound to its version', v8Upload.status === 201 && crossVersion.status === 401);
    const relogin = await api('POST', '/api/auth/login', { email: 'admin1@example.com', password: 'Password123' });
    const preChangeToken = relogin.body?.token;
    const meBefore = await api('GET', '/api/auth/me', null, preChangeToken);
    const changePw = await api('POST', '/api/auth/change-password', { currentPassword: 'Password123', newPassword: 'Admin1New123!' }, preChangeToken);
    const meAfter = await api('GET', '/api/auth/me', null, preChangeToken);
    const reloginNew = await api('POST', '/api/auth/login', { email: 'admin1@example.com', password: 'Admin1New123!' });
    check('password change revokes prior sessions', meBefore.status === 200 && changePw.status === 200
      && meAfter.status === 401 && reloginNew.status === 200);

    // 11. CLI tests
    const cli = (args) => new Promise((resolve) => {
      const p = spawn('node', [path.join(__dirname, '..', 'cli.js'), '--host', '127.0.0.1', '--port', String(PORT), ...args], {
        timeout: 30000,
        env: { ...process.env, PHONELINK_SESSION_FILE: TEST_SESSION },
      });
      let stdout = '';
      let stderr = '';
      p.stdout.on('data', (c) => (stdout += c));
      p.stderr.on('data', (c) => (stderr += c));
      p.on('close', (status) => resolve({ status, stdout, stderr }));
    });

    let r = await cli(['login', TOP_ADMIN_EMAIL, TOP_ADMIN_PASS]);
    check('cli login as top admin', r.status === 0 && /top_admin/.test(r.stdout), r.stderr);

    r = await cli(['devices']);
    check('cli devices lists both phones', r.status === 0 && /Phone Alpha/.test(r.stdout) && /Phone Beta/.test(r.stdout), r.stdout);

    r = await cli(['--device', claim1.body.device.id, 'ping']);
    check('cli ping device 1', r.status === 0 && /round trip/.test(r.stdout), r.stderr);
    r = await cli(['accessibility', 'on']);
    check('cli accessibility on', r.status === 0 && /Accessibility on/.test(r.stdout), `${r.stdout} ${r.stderr}`);
    r = await cli(['accessibility', 'status']);
    check('cli accessibility status shows active', r.status === 0 && /active:\s+yes/.test(r.stdout), `${r.stdout} ${r.stderr}`);
    r = await cli(['screen', 'keyframe']);
    check('cli screen keyframe', r.status === 0 && /keyframe requested/.test(r.stdout), `${r.stdout} ${r.stderr}`);

    r = await cli(['--device', claim1.body.device.id, 'open-app', 'com.example.capture']);
    check('cli open-app opens package on device', r.status === 0 && /opened com\.example\.capture/.test(r.stdout), r.stderr);

    const pushPath = `/tmp/phonelink-push-${process.pid}.apk`;
    fs.writeFileSync(pushPath, fakeApk);
    r = await cli(['push', pushPath, '--package', 'com.example.clipush', '--version-name', '9.9', '--version-code', '99', '--name', 'CLI Push App']);
    check('cli push uploads APK to library', r.status === 0 && /pushed CLI Push App/.test(r.stdout), `${r.stdout} ${r.stderr}`);
    r = await cli(['push', pushPath, '--package', 'com.example.clipush', '--version-name', '9.9', '--version-code', '99']);
    check('cli push duplicate version fails cleanly', r.status !== 0 && /already exists/.test(r.stderr), `${r.stdout} ${r.stderr}`);
    r = await cli(['push', pushPath, '--package', 'com.example.clipush', '--version-name', '9.10', '--version-code', '100', '--target', 'platform']);
    check('cli push --target platform publishes platform-wide', r.status === 0 && /target: platform/.test(r.stdout), `${r.stdout} ${r.stderr}`);
    const admin1Relogin = await api('POST', '/api/auth/login', { email: 'admin1@example.com', password: 'Admin1New123!' });
    const cliPushLib = await api('GET', '/api/apps', null, admin1Relogin.body?.token);
    check('cli-pushed platform app visible to other admins', (cliPushLib.body?.apps || []).some(
      (a) => a.packageName === 'com.example.clipush' && a.visibility === 'platform'));
    r = await cli(['push', pushPath, '--package', 'com.example.clipush2', '--version-code', '1', '--target', 'bogus']);
    check('cli push rejects invalid --target', r.status !== 0 && /--target must be/.test(r.stderr), `${r.stdout} ${r.stderr}`);
    fs.rmSync(pushPath, { force: true });

    r = await cli(['--device', claim1.body.device.id, 'unlock', '1234']);
    check('cli unlock enters the lock PIN', r.status === 0 && /screen unlocked/.test(r.stdout), r.stderr);

    r = await cli(['--device', claim1.body.device.id, 'locate', 'history']);
    check('cli locate history prints final 5', r.status === 0 && /5\./.test(r.stdout), r.stdout);

    const shotPath = `/tmp/phonelink-shot-${process.pid}.jpg`;
    r = await cli(['--device', claim1.body.device.id, 'screen', 'screenshot', shotPath]);
    check('cli screen screenshot saves cached frame', r.status === 0 && fs.readFileSync(shotPath).equals(jpeg), r.stderr);

    const stubBin = `/tmp/phonelink-stubbin-${process.pid}`;
    fs.mkdirSync(stubBin, { recursive: true });
    fs.writeFileSync(path.join(stubBin, 'xdg-open'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const prevPath = process.env.PATH;
    process.env.PATH = `${stubBin}:${prevPath}`;
    r = await cli(['--device', claim1.body.device.id, 'screen', 'open']);
    process.env.PATH = prevPath;
    check('cli screen open targets the device mirror page', r.status === 0
      && r.stdout.includes(`/console/devices/${claim1.body.device.id}/mirror`), `${r.stdout} ${r.stderr}`);
    fs.rmSync(stubBin, { recursive: true, force: true });
    fs.rmSync(shotPath, { force: true });

    // 12. No hardcoded host: session reuse, --host= form, env vars, flag precedence
    const cliRaw = (args, extraEnv = {}) => new Promise((resolve) => {
      const p = spawn('node', [path.join(__dirname, '..', 'cli.js'), ...args], {
        timeout: 30000,
        env: { ...process.env, PHONELINK_SESSION_FILE: TEST_SESSION, PHONELINK_HOST: '', PHONELINK_PORT: '', ...extraEnv },
      });
      let stdout = '';
      let stderr = '';
      p.stdout.on('data', (c) => (stdout += c));
      p.stderr.on('data', (c) => (stderr += c));
      p.on('close', (status) => resolve({ status, stdout, stderr }));
    });

    r = await cliRaw(['devices']);
    check('cli reuses host/port saved at login (no --host flag)', r.status === 0 && /Phone Alpha/.test(r.stdout), r.stderr);

    r = await cliRaw([`--host=127.0.0.1`, `--port=${PORT}`, 'devices']);
    check('cli accepts --host=/--port= form', r.status === 0 && /Phone Alpha/.test(r.stdout), r.stderr);

    r = await cliRaw(['--host', `http://127.0.0.1:${PORT}/`, 'devices']);
    check('cli normalizes pasted http://host:port/ URL', r.status === 0 && /Phone Alpha/.test(r.stdout), r.stderr);

    r = await cliRaw(['devices'], { PHONELINK_HOST: '127.0.0.1', PHONELINK_PORT: String(PORT) });
    check('cli honors PHONELINK_HOST/PHONELINK_PORT env', r.status === 0 && /Phone Alpha/.test(r.stdout), r.stderr);

    const stale = JSON.parse(fs.readFileSync(TEST_SESSION, 'utf8'));
    fs.writeFileSync(TEST_SESSION, JSON.stringify({ ...stale, host: '127.0.0.1', port: 1 }));
    r = await cliRaw(['devices']);
    check('cli fails against stale session host (simulated IP change)', r.status !== 0, r.stdout);
    r = await cliRaw(['--host', '127.0.0.1', '--port', String(PORT), 'devices']);
    check('cli --host flag overrides stale session host', r.status === 0 && /Phone Alpha/.test(r.stdout), r.stderr);

    screenWs.close();
    phone1Ws.close();
    phone2Ws.close();
    admin1Ws.close();
    topWs.close();
  } finally {
    server.kill('SIGINT');
    webStub.close();
    await wait(300);
    for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`, TEST_SESSION]) {
      fs.rmSync(f, { force: true });
    }
  }

  if (failures > 0) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
  }
  console.log('\nall v2 checks passed');
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
