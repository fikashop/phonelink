#!/usr/bin/env node
'use strict';

/* PhoneLink v2 CLI — command your managed devices from the terminal.
 *
 * Interactive:  node cli.js [--host 127.0.0.1] [--port 7842] [--token <jwt>] [--device <id>]
 * One-shot:     node cli.js [flags] <command> [args...]
 */

const { WebSocket } = require('ws');
const http = require('http');
const https = require('https');
const readline = require('readline');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

/* ---------- colors ---------- */

const C = process.stdout.isTTY
  ? { dim: '\x1b[2m', bold: '\x1b[1m', blue: '\x1b[34m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', reset: '\x1b[0m' }
  : { dim: '', bold: '', blue: '', green: '', red: '', yellow: '', reset: '' };

/* ---------- args ---------- */

const SESSION_PATH = process.env.PHONELINK_SESSION_FILE || path.join(os.homedir(), '.phonelink', 'session.json');

// The relay address is resolved per run, in this order: --host/--port
// flags > PHONELINK_HOST/PHONELINK_PORT env > the host/port saved in the
// login session > the production default below. Passing --host (and
// usually --port) always overrides the default, as before.
const DEFAULT_HOST = 'phonelink.fikashop.app';
const DEFAULT_PORT = 7842; // fallback port for custom --host targets
const DEFAULT_SECURE_PORT = 443; // port used with the default host

function normalizeHostValue(raw) {
  let value = String(raw || '').trim();
  if (!value) return { host: '', port: null };
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split('/')[0];
  let port = null;
  if (value.startsWith('[')) {
    const end = value.indexOf(']');
    if (end >= 0 && value[end + 1] === ':') {
      port = Number(value.slice(end + 2)) || null;
      value = value.slice(0, end + 1);
    }
  } else if (/^[^:]+:\d+$/.test(value)) {
    const idx = value.lastIndexOf(':');
    port = Number(value.slice(idx + 1)) || null;
    value = value.slice(0, idx);
  }
  return { host: value, port };
}

function firstNonEmpty(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

const argv = process.argv.slice(2);
const opts = {
  host: DEFAULT_HOST,
  port: DEFAULT_PORT,
  timeout: 30000,
  json: false,
  tls: /^(1|true|yes)$/i.test(process.env.PHONELINK_TLS || ''),
  token: process.env.PHONELINK_TOKEN || '',
  email: process.env.PHONELINK_EMAIL || '',
  password: process.env.PHONELINK_PASSWORD || '',
  deviceId: process.env.PHONELINK_DEVICE_ID || '',
  webPort: Number(process.env.PHONELINK_WEB_PORT) || 0,
  push: {
    name: '',
    packageName: '',
    versionName: '',
    versionCode: '',
    minSdk: '',
    notes: '',
    target: 'owner',
    shareWith: '',
  },
};
const commandArgs = [];
let explicitHost = null;
let explicitPort = null;

for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i];
  if (a === '--host') explicitHost = argv[++i] ?? explicitHost;
  else if (a.startsWith('--host=')) explicitHost = a.slice('--host='.length);
  else if (a === '--port' || a === '-p') explicitPort = Number(argv[++i]) || explicitPort;
  else if (a.startsWith('--port=')) explicitPort = Number(a.slice('--port='.length)) || explicitPort;
  else if (a === '--timeout' || a === '-t') opts.timeout = Number(argv[++i]) || opts.timeout;
  else if (a === '--token') opts.token = argv[++i] ?? opts.token;
  else if (a === '--email') opts.email = argv[++i] ?? opts.email;
  else if (a === '--password') opts.password = argv[++i] ?? opts.password;
  else if (a === '--device' || a === '-d') opts.deviceId = argv[++i] ?? opts.deviceId;
  else if (a.startsWith('--web-port=')) opts.webPort = Number(a.slice('--web-port='.length)) || opts.webPort;
  else if (a === '--web-port') opts.webPort = Number(argv[++i]) || opts.webPort;
  else if (a === '--tls') opts.tls = true;
  else if (a === '--json') opts.json = true;
  else if (a.startsWith('--name=')) opts.push.name = a.slice('--name='.length);
  else if (a === '--name') opts.push.name = argv[++i] ?? opts.push.name;
  else if (a.startsWith('--package=')) opts.push.packageName = a.slice('--package='.length);
  else if (a === '--package') opts.push.packageName = argv[++i] ?? opts.push.packageName;
  else if (a.startsWith('--version-name=')) opts.push.versionName = a.slice('--version-name='.length);
  else if (a === '--version-name') opts.push.versionName = argv[++i] ?? opts.push.versionName;
  else if (a.startsWith('--version-code=')) opts.push.versionCode = a.slice('--version-code='.length);
  else if (a === '--version-code') opts.push.versionCode = argv[++i] ?? opts.push.versionCode;
  else if (a.startsWith('--min-sdk=')) opts.push.minSdk = a.slice('--min-sdk='.length);
  else if (a === '--min-sdk') opts.push.minSdk = argv[++i] ?? opts.push.minSdk;
  else if (a.startsWith('--notes=')) opts.push.notes = a.slice('--notes='.length);
  else if (a === '--notes' || a === '--release-notes') opts.push.notes = argv[++i] ?? opts.push.notes;
  else if (a.startsWith('--target=')) opts.push.target = a.slice('--target='.length);
  else if (a === '--target' || a === '--visibility') opts.push.target = argv[++i] ?? opts.push.target;
  else if (a.startsWith('--visibility=')) opts.push.target = a.slice('--visibility='.length);
  else if (a.startsWith('--share-with=')) opts.push.shareWith = a.slice('--share-with='.length);
  else if (a === '--share-with') opts.push.shareWith = argv[++i] ?? opts.push.shareWith;
  else if (a === '--help' || a === '-h') {
    printHelp();
    process.exit(0);
  } else commandArgs.push(a);
}

// Resolve relay address: flag > env > saved session > production default.
{
  const saved = loadSession();
  const configuredHost = firstNonEmpty(explicitHost, process.env.PHONELINK_HOST, saved.host);
  const usingDefaultHost = !configuredHost;
  const rawHost = configuredHost || DEFAULT_HOST;
  const { host, port: hostPort } = normalizeHostValue(rawHost);
  opts.host = host || DEFAULT_HOST;
  const envPort = Number(process.env.PHONELINK_PORT) || null;
  const savedPort = Number(saved.port) || null;
  opts.port = explicitPort || envPort || hostPort || savedPort
    || (usingDefaultHost ? DEFAULT_SECURE_PORT : DEFAULT_PORT);
  // Saved session TLS applies unless PHONELINK_TLS explicitly sets it;
  // PHONELINK_TLS=0 is the documented opt-out even for saved sessions.
  if (process.env.PHONELINK_TLS == null && saved.tls === true) opts.tls = true;
  // The default production host is HTTPS-only; custom --host targets keep
  // their previous plain-HTTP behavior unless --tls/PHONELINK_TLS is given.
  // PHONELINK_TLS=0 explicitly opts out of TLS even for the default host.
  if (usingDefaultHost && process.env.PHONELINK_TLS == null) opts.tls = true;
}

const oneShot = commandArgs.length > 0;

/* ---------- session ---------- */

function loadSession() {
  try {
    return JSON.parse(fs.readFileSync(SESSION_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function saveSession(patch) {
  const next = { ...loadSession(), ...patch };
  fs.mkdirSync(path.dirname(SESSION_PATH), { recursive: true, mode: 0o700 });
  fs.writeFileSync(SESSION_PATH, JSON.stringify(next, null, 2), { mode: 0o600 });
}

/* ---------- state ---------- */

const ROOT = '/storage/emulated/0';

const session = loadSession();

const state = {
  ws: null,
  open: false,
  user: null,
  devices: [],
  activeDeviceId: opts.deviceId || session.deviceId || '',
  phone: false,
  device: null,
  battery: null,
  nextId: 1,
  pending: new Map(),
  cwd: session.cwd || ROOT,
  lastListing: null,
  closing: false,
  gotSnapshot: false,
  rawListeners: new Set(),
  screen: { width: 720, fps: 30, quality: 70 },
};

/* ---------- HTTP / WS transport ---------- */

function httpRequest(method, pathname, body = null, token = opts.token) {
  return new Promise((resolve, reject) => {
    const mod = opts.tls ? https : http;
    const payload = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);

    const req = mod.request(
      { host: opts.host, port: opts.port, path: pathname, method, headers },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          let parsed = {};
          try {
            parsed = data ? JSON.parse(data) : {};
          } catch {
            parsed = { raw: data };
          }
          if (res.statusCode >= 400) {
            reject(new Error(parsed.error || `HTTP ${res.statusCode}`));
          } else {
            resolve(parsed);
          }
        });
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function httpUpload(pathname, filePath, params = {}) {
  return new Promise((resolve, reject) => {
    const mod = opts.tls ? https : http;
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch {
      reject(new Error(`file not found: ${filePath}`));
      return;
    }
    if (!stat.isFile()) {
      reject(new Error(`not a file: ${filePath}`));
      return;
    }
    const qs = new URLSearchParams(
      Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')),
    ).toString();
    const headers = { 'Content-Type': 'application/octet-stream', 'Content-Length': stat.size };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;

    const req = mod.request(
      { host: opts.host, port: opts.port, path: `${pathname}${qs ? `?${qs}` : ''}`, method: 'POST', headers },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          if (!opts.json) process.stderr.write('\n');
          let parsed = {};
          try {
            parsed = data ? JSON.parse(data) : {};
          } catch {
            parsed = { raw: data };
          }
          if (res.statusCode >= 400) {
            const err = new Error(parsed.error || `HTTP ${res.statusCode}`);
            err.statusCode = res.statusCode;
            reject(err);
          } else {
            resolve(parsed);
          }
        });
      },
    );
    req.on('error', reject);

    const stream = fs.createReadStream(filePath);
    let sent = 0;
    let lastPct = -1;
    stream.on('data', (chunk) => {
      sent += chunk.length;
      if (!opts.json && stat.size > 0) {
        const pct = Math.floor((sent / stat.size) * 100);
        if (pct !== lastPct && pct % 5 === 0) {
          lastPct = pct;
          process.stderr.write(`\rpushing ${path.basename(filePath)}… ${pct}%`);
        }
      }
    });
    stream.on('error', reject);
    stream.pipe(req);
  });
}

function wsUrl() {
  const proto = opts.tls ? 'wss' : 'ws';
  return `${proto}://${opts.host}:${opts.port}/ws/admin?token=${encodeURIComponent(opts.token)}`;
}

function syncActiveDevice() {
  if (state.devices.length > 0) {
    const known = state.activeDeviceId && state.devices.some((d) => d.id === state.activeDeviceId);
    if (!known) {
      // The saved device was re-paired/removed and got a new id — follow the fleet.
      const online = state.devices.find((d) => d.isOnline);
      state.activeDeviceId = (online || state.devices[0]).id;
      saveSession({ deviceId: state.activeDeviceId });
    }
  }
  const active = state.devices.find((d) => d.id === state.activeDeviceId) || null;
  state.device = active;
  state.phone = Boolean(active && active.isOnline);
  state.battery = active?.battery || null;
}

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl());
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { ws.close(); } catch {}
        reject(new Error(`cannot reach server ${opts.host}:${opts.port} — is the relay running there? Pass --host <ip> if the server IP changed (login once to save it).`));
      }
    }, 6000);

    ws.on('open', () => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        state.ws = ws;
        state.open = true;
        resolve();
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    ws.on('close', () => {
      if (state.open && !oneShot) {
        state.open = false;
        console.log(`${C.red}server connection lost — reconnecting…${C.reset}`);
        setTimeout(() => connect().catch(() => undefined), 2000).unref?.();
      }
    });
    ws.on('message', (data) => {
      // Binary file-stream chunk (kind=4): [kind u8][headerLen u16be]
      // [header JSON][raw bytes] — routed to the streaming pending entry.
      if (Buffer.isBuffer(data) && data.length >= 3 && data[0] === 4) {
        try {
          const headerLen = data.readUInt16BE(1);
          if (3 + headerLen <= data.length) {
            const header = JSON.parse(data.subarray(3, 3 + headerLen).toString('utf8'));
            const entry = state.pending.get(header.id);
            if (entry?.onChunk) {
              entry.received += data.length - 3 - headerLen;
              entry.armIdle?.();
              try { entry.onChunk(data.subarray(3 + headerLen), header); } catch { /* ignore sink errors */ }
              if (header.final) {
                state.pending.delete(header.id);
                clearTimeout(entry.timer);
                entry.resolve({ total: Number(header.total) || entry.received, size: entry.received });
              }
            }
          }
        } catch { /* malformed frame: drop */ }
        return;
      }
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      switch (msg.t) {
        case 'devices_snapshot':
          state.user = msg.user || null;
          state.devices = msg.devices || [];
          state.gotSnapshot = true;
          syncActiveDevice();
          break;
        case 'device_paired':
          if (msg.device) {
            state.devices = [...state.devices.filter((d) => d.id !== msg.device.id), msg.device];
            syncActiveDevice();
          }
          break;
        case 'device_state': {
          if (msg.device) {
            const idx = state.devices.findIndex((d) => d.id === msg.deviceId);
            if (idx >= 0) state.devices[idx] = msg.device;
            else state.devices.push(msg.device);
            syncActiveDevice();
          }
          break;
        }
        case 'device_status':
          if (msg.deviceId === state.activeDeviceId) {
            state.battery = msg.battery || state.battery;
          }
          break;
        case 'res': {
          const entry = state.pending.get(msg.id);
          if (entry) {
            state.pending.delete(msg.id);
            clearTimeout(entry.timer);
            if (msg.ok) entry.resolve(msg.data);
            else entry.reject(new Error(msg.err || 'command failed'));
          }
          break;
        }
        default:
          break;
      }
      for (const listener of state.rawListeners) {
        try {
          listener(msg);
        } catch {
          // ignore listener errors
        }
      }
    });
  });
}

function waitSnapshot(maxMs = 1200) {
  if (state.gotSnapshot) return Promise.resolve();
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = setInterval(() => {
      if (state.gotSnapshot || Date.now() - start >= maxMs) {
        clearInterval(tick);
        resolve();
      }
    }, 25);
  });
}

function serverRequest(type, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    if (!state.open) {
      reject(new Error('not connected to server'));
      return;
    }
    const id = state.nextId;
    state.nextId += 1;
    const timer = setTimeout(() => {
      state.rawListeners.delete(listener);
      reject(new Error(`${type} timed out`));
    }, timeoutMs);
    const listener = (msg) => {
      if (msg.t !== type || msg.id !== id) return;
      clearTimeout(timer);
      state.rawListeners.delete(listener);
      resolve(msg);
    };
    state.rawListeners.add(listener);
    state.ws.send(JSON.stringify({ t: type, id, deviceId: state.activeDeviceId }));
  });
}

/* ---------- screen-stream E2E (matches phone ScreenCrypto + web console) ---------- */

let screenE2eSession = null;

function b64urlToBuffer(value) {
  return Buffer.from(String(value).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

function exactArrayBuffer(buf) {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

async function negotiateScreenE2E(timeoutMs = 8000) {
  if (!state.open) throw new Error('not connected to server');
  if (!screenE2eSession) {
    const keyPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const rawPub = Buffer.from(await crypto.subtle.exportKey('raw', keyPair.publicKey));
    screenE2eSession = {
      sessionId: crypto.randomUUID(),
      keyPair,
      pubB64: rawPub.toString('base64url'),
      aesKey: null,
    };
  }
  const session = screenE2eSession;
  const ack = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      state.rawListeners.delete(listener);
      reject(new Error('screen E2E negotiation timed out — is screen sharing running on an updated PhoneLink client?'));
    }, timeoutMs);
    const listener = (msg) => {
      if (msg.t !== 'screen_e2e_ack' || msg.sessionId !== session.sessionId) return;
      clearTimeout(timer);
      state.rawListeners.delete(listener);
      resolve(msg);
    };
    state.rawListeners.add(listener);
    // The relay only sends the ack to admins subscribed to this screen.
    state.ws.send(JSON.stringify({ t: 'subscribe_screen', deviceId: state.activeDeviceId }));
    state.ws.send(JSON.stringify({
      t: 'screen_e2e_hello',
      deviceId: state.activeDeviceId,
      sessionId: session.sessionId,
      pub: session.pubB64,
    }));
  });
  const peer = await crypto.subtle.importKey(
    'raw', exactArrayBuffer(b64urlToBuffer(ack.pub)), { name: 'ECDH', namedCurve: 'P-256' }, false, [],
  );
  const shared = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: peer }, session.keyPair.privateKey, 256,
  );
  const salt = await crypto.subtle.digest('SHA-256', Buffer.from(session.sessionId, 'utf8'));
  const hkdfKey = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  session.aesKey = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: Buffer.from('phonelink-screen-e2e-v1', 'utf8') },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  return session;
}

async function decryptScreenFrame(session, frame) {
  if (!session?.aesKey) throw new Error('screen E2E key not negotiated');
  if (frame.enc !== 'aes-gcm-p256') throw new Error('unexpected non-encrypted screen frame (refusing plaintext screenshot)');
  const seq = Number(frame.seq) || 0;
  const plain = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: exactArrayBuffer(b64urlToBuffer(frame.iv)),
      additionalData: Buffer.from(`frame:${session.sessionId}:${seq}`, 'utf8'),
    },
    session.aesKey,
    exactArrayBuffer(b64urlToBuffer(frame.data)),
  );
  return Buffer.from(plain);
}

function cmd(name, args, timeoutMs, extra = {}) {
  return new Promise((resolve, reject) => {
    if (!state.open) {
      reject(new Error('not connected to server'));
      return;
    }
    if (!state.activeDeviceId) {
      reject(new Error('no target device selected — run "devices" or pass --device <id>'));
      return;
    }
    const id = state.nextId;
    state.nextId += 1;
    const timer = setTimeout(() => {
      state.pending.delete(id);
      reject(new Error(`${name} timed out`));
    }, timeoutMs ?? opts.timeout);
    state.pending.set(id, { resolve, reject, timer });
    state.ws.send(JSON.stringify({ t: 'cmd', id, deviceId: state.activeDeviceId, cmd: name, args: args || {}, ...extra }));
  });
}

// Streamed binary command (fs_chunk_bin): onChunk(rawBytes, header) per
// 64KiB frame; resolves {total, size} on the final frame. The timeout is
// an idle timeout renewed per chunk, so slow links stall rather than fail.
function cmdBinary(name, args, onChunk, idleMs = 30000) {
  return new Promise((resolve, reject) => {
    if (!state.open) {
      reject(new Error('not connected to server'));
      return;
    }
    if (!state.activeDeviceId) {
      reject(new Error('no target device selected — run "devices" or pass --device <id>'));
      return;
    }
    const id = state.nextId;
    state.nextId += 1;
    const entry = { resolve, reject, onChunk, received: 0, timer: null, armIdle: null };
    entry.armIdle = () => {
      clearTimeout(entry.timer);
      entry.timer = setTimeout(() => {
        state.pending.delete(id);
        reject(new Error(`${name} timed out`));
      }, idleMs);
    };
    entry.armIdle();
    state.pending.set(id, entry);
    state.ws.send(JSON.stringify({ t: 'cmd', id, deviceId: state.activeDeviceId, cmd: name, args: args || {}, timeoutMs: idleMs }));
  });
}

// Accessibility actions, kept separate so names match what they do:
//   on    — force-enable the PhoneLink service (verified active)
//   off   — disable the PhoneLink service
//   block — lock permitted services to PhoneLink only (Device Owner policy)
//   allow — clear that lock
// Older phone apps lack accessibility_on/off: fall back to the legacy
// permit command for `on`, and refuse `off` with an update message.
async function accessibilityCommand(args) {
  const arg = (args[0] || 'status').toLowerCase();
  const status = () => cmd('dpc_accessibility_status');
  if (arg === 'status' || arg === '') {
    const s = await status();
    console.log(`active:    ${s.active ? 'yes' : 'no'}`);
    if (s.enabled !== undefined) console.log(`enabled:   ${s.enabled ? 'yes (in Android Settings list)' : 'no'}`);
    console.log(`locked:    ${s.locked ? 'yes (PhoneLink only)' : 'no'}`);
    if (s.deviceOwner !== undefined) console.log(`device owner: ${s.deviceOwner ? 'yes' : 'no — on/off needs Device Owner'}`);
    return;
  }
  if (['on', 'enable', 'true', '1'].includes(arg)) {
    try {
      const r = await cmd('accessibility_on');
      if (r?.result !== 'on') {
        throw new Error(`accessibility did not turn on (${r?.reason || 'service inactive'}) — enable PhoneLink in Android Settings > Accessibility`);
      }
      const s = await status();
      ok(`Accessibility on (service active)${s.locked ? ' · locked to PhoneLink only' : ''}`);
    } catch (e) {
      if (!/unknown command/.test(e.message)) throw e;
      const r = await cmd('dpc_permit_accessibility', { enable: true });
      if (r.result !== 'updated') throw new Error(r.reason || 'failed to change accessibility policy');
      const s = await status();
      ok(`Accessibility locked to PhoneLink${s.active ? ' (service active)' : ' — older app: enable PhoneLink in Settings once, then it stays locked'}`);
    }
    return;
  }
  if (['off', 'disable', 'false', '0'].includes(arg)) {
    try {
      const r = await cmd('accessibility_off');
      if (r?.result !== 'off') {
        throw new Error(`accessibility did not turn off (${r?.reason || 'service still active'})`);
      }
    } catch (e) {
      if (/unknown command/.test(e.message)) {
        throw new Error('turning accessibility off remotely needs an updated PhoneLink app on the phone');
      }
      throw e;
    }
    const s = await status();
    ok(`Accessibility off${s.locked ? ' · policy lock still on — enforcement may turn PhoneLink back on (allow clears the lock)' : ''}`);
    return;
  }
  if (['block', 'lock'].includes(arg)) {
    const r = await cmd('dpc_permit_accessibility', { action: 'block', enable: true });
    if (r.result !== 'updated') throw new Error(r.reason || 'failed to block accessibility services');
    const s = await status();
    if (!s.locked) throw new Error('accessibility block was not confirmed by the phone');
    ok('Accessibility blocked for other services — locked to PhoneLink only (on/off unchanged)');
    return;
  }
  if (['allow', 'unlock', 'clear'].includes(arg)) {
    const r = await cmd('dpc_permit_accessibility', { action: 'allow', enable: false });
    if (r.result !== 'updated') throw new Error(r.reason || 'failed to clear accessibility restriction');
    const s = await status();
    if (s.locked) throw new Error('accessibility allow was not confirmed by the phone');
    ok('Accessibility allowed — restriction cleared (on/off unchanged)');
    return;
  }
  throw new Error('usage: accessibility <status|on|off|block|allow>');
}

// Download a remote file to an open fd: binary streaming first, falling
// back to the legacy fs_chunk/base64 loop when the phone APK predates
// fs_chunk_bin (error before any byte arrived). A failure mid-stream is
// rethrown rather than restarting from zero with a corrupt mix.
async function downloadToFd(remotePath, fd, onProgress) {
  let offset = 0;
  try {
    await cmdBinary('fs_chunk_bin', { path: remotePath }, (chunk, meta) => {
      fs.writeSync(fd, chunk);
      offset += chunk.length;
      onProgress?.(offset, meta.total);
    });
    return offset;
  } catch (e) {
    if (offset > 0) throw e;
    while (true) {
      const chunk = await cmd('fs_chunk', { path: remotePath, start: offset, length: 524288 }, 60000);
      if (!chunk.b64) break;
      const buf = Buffer.from(chunk.b64, 'base64');
      fs.writeSync(fd, buf);
      offset += chunk.size;
      onProgress?.(offset, chunk.total);
      if (offset >= chunk.total) break;
    }
    return offset;
  }
}

/* ---------- formatting ---------- */

function formatSize(bytes) {
  if (bytes == null) return '--';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let u = 'B';
  for (const unit of units) {
    if (v < 1024) break;
    v /= 1024;
    u = u === 'B' ? unit : unit;
  }
  return `${v.toFixed(valuePrecision(v))} ${u}`;
}

function valuePrecision(v) {
  return v < 10 ? 1 : 0;
}

function fmtTime(ms) {
  if (!ms) return '--';
  const d = new Date(ms);
  return d.toISOString().slice(0, 10) + ' ' + d.toTimeString().slice(0, 5);
}

function fmtDuration(ms) {
  if (!ms && ms !== 0) return '--';
  const total = Math.floor(ms / 1000);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const parts = [];
  if (days) parts.push(`${days}d`);
  if (days || hours) parts.push(`${hours}h`);
  parts.push(`${minutes}m`);
  return parts.join(' ');
}

function formatCoords(lat, lon) {
  return `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
}

function ok(text) {
  console.log(`${C.green}${text}${C.reset}`);
}

function fail(text) {
  console.error(`${C.red}${text}${C.reset}`);
}

/* ---------- command handlers ---------- */

const KEY_CODES = {
  home: 3, back: 4, enter: 66, return: 66, delete: 67, del: 67, backspace: 67, erase: 67,
  forwarddelete: 112, shift: 59, capslock: 115, comma: 55, period: 56, tab: 61, space: 62,
  escape: 111, esc: 111, left: 21, right: 22, up: 19, down: 20, movehome: 122, moveend: 123,
  appswitch: 187, recents: 187, notifications: 83, search: 84, volumeup: 24, volup: 24,
  volumedown: 25, voldown: 25, mute: 164,
};

const handlers = {
  async login(args) {
    const email = args[0] || opts.email;
    const password = args[1] || opts.password;
    if (!email || !password) throw new Error('usage: login <email> <password>');
    const res = await httpRequest('POST', '/api/auth/login', { email, password }, '');
    opts.token = res.token;
    saveSession({ token: res.token, email: res.user.email, role: res.user.role, host: opts.host, port: opts.port, tls: opts.tls });
    ok(`logged in as ${res.user.email} (${res.user.role})`);
  },

  async logout() {
    fs.writeFileSync(SESSION_PATH, JSON.stringify({}), { mode: 0o600 });
    opts.token = '';
    state.activeDeviceId = '';
    ok('logged out — run "phonelink login <email> <password>" to continue');
  },

  async claim(args) {
    const pairingToken = args[0];
    const alias = args[1] || null;
    if (!pairingToken) throw new Error('usage: claim <pairingToken> [alias]');
    const res = await httpRequest('POST', '/api/pairing/claim', { pairingToken, alias });
    const device = res.device;
    ok(`claimed device ${device.id} (${device.model || device.name || 'unknown'})`);
    state.activeDeviceId = device.id;
    saveSession({ deviceId: device.id });
  },

  async devices() {
    const { devices } = await httpRequest('GET', '/api/devices');
    state.devices = devices;
    syncActiveDevice();
    if (devices.length === 0) {
      console.log('no devices linked');
      return;
    }
    console.log(`${C.bold}MANAGED DEVICES (${devices.length})${C.reset}\n`);
    console.log('ID                                    MODEL            ADMIN                  STATUS');
    for (const d of devices) {
      const mark = d.id === state.activeDeviceId ? '* ' : '  ';
      const st = d.isOnline ? `${C.green}ONLINE${C.reset}` : `${C.dim}OFFLINE${C.reset}`;
      console.log(
        `${mark}${d.id.padEnd(36)}  ${String(d.alias || d.model || '?').slice(0, 15).padEnd(15)}  ${String(d.adminEmail || '-').slice(0, 21).padEnd(21)}  ${st}`,
      );
    }
  },

  async use(args) {
    const id = args[0];
    if (!id) throw new Error('usage: use <deviceId>');
    const match = state.devices.find((d) => d.id === id || d.id.startsWith(id));
    if (!match) throw new Error(`device not found: ${id}`);
    state.activeDeviceId = match.id;
    syncActiveDevice();
    saveSession({ deviceId: match.id });
    ok(`active device: ${match.alias || match.model || match.id} (${match.id})`);
  },

  async status() {
    if (!state.device) {
      console.log('phone: none selected');
      return;
    }
    const d = state.device;
    console.log(`id:     ${d.id}`);
    console.log(`phone:  ${d.alias || d.model || d.name} (${d.os || ''} ${d.osVersion || ''}) [${d.isOnline ? 'online' : 'offline'}]`);
    if (state.battery) {
      const b = state.battery;
      console.log(`battery: ${b.level}%${b.charging ? ' charging' : ''}${b.lowPower ? ' · power saver' : ''}`);
    }
    console.log(`cwd:    ${state.cwd}`);
  },

  async ping() {
    const start = Date.now();
    await cmd('ping', {}, 10000);
    ok(`round trip ${Date.now() - start} ms`);
  },

  async battery() {
    state.battery = await cmd('battery');
    const b = state.battery;
    console.log(`level:       ${b.level}%`);
    console.log(`charging:    ${b.charging ? `yes (${b.plugged || 'plugged'})` : 'no'}`);
    if (b.temperature != null) console.log(`temperature: ${b.temperature.toFixed(1)} °C`);
    if (b.health) console.log(`health:      ${b.health}`);
    if (b.voltage != null) console.log(`voltage:     ${b.voltage} mV`);
    console.log(`power saver: ${b.lowPower || b.powerSave ? 'on' : 'off'}`);
    if (b.screenOn != null) console.log(`screen:      ${b.screenOn ? 'on' : 'off'}`);
  },

  async power() {
    const p = await cmd('power');
    console.log(`screen:      ${p.screenOn ? 'on' : 'off'}`);
    console.log(`battery:     ${p.level}%${p.charging ? ' (charging)' : ''}`);
    console.log(`power saver: ${p.lowPower || p.powerSave ? 'on' : 'off'}`);
    console.log(`plugged:     ${p.plugged || 'none'}`);
    if (p.temperature != null) console.log(`temperature: ${p.temperature.toFixed(1)} °C`);
    console.log(`health:      ${p.health || 'unknown'}`);
    console.log(`uptime:      ${fmtDuration(p.uptimeMs)}`);
  },

  async wake() {
    const result = await cmd('wake');
    ok(result.result === 'already-on' ? 'screen is already on' : 'screen woken');
  },

  async uptime() {
    const { uptimeMs } = await cmd('uptime');
    console.log(fmtDuration(uptimeMs));
  },

  async storage() {
    const s = await cmd('storage');
    const row = (label, total, free) =>
      `${label.padEnd(10)} ${formatSize(free)} free of ${formatSize(total)} (${total ? Math.round((free / total) * 100) : 0}% free)`;
    console.log(row('internal', s.internalTotal, s.internalFree));
    console.log(row('shared', s.sharedTotal, s.sharedFree));
  },

  async memory() {
    const m = await cmd('memory');
    const used = m.total - m.available;
    console.log(`total:     ${formatSize(m.total)}`);
    console.log(`available: ${formatSize(m.available)}`);
    console.log(`used:      ${formatSize(used)}${m.lowMemory ? ' (system reports low memory)' : ''}`);
  },

  async display() {
    const d = await cmd('display');
    console.log(`resolution: ${d.width} x ${d.height}`);
    console.log(`density:    ${d.densityDpi} dpi (${d.density.toFixed(2)}x)`);
    console.log(`refresh:    ${d.refreshRate} Hz`);
  },

  async network() {
    const n = await cmd('network');
    console.log(`connection: ${n.type}`);
    console.log(`online:     ${n.online ? 'yes' : 'no'}${n.validated ? ' (internet reachable)' : ''}`);
    console.log(`metered:    ${n.metered ? 'yes' : 'no'}`);
    const ips = [...(n.ip || [])];
    if (n.lanIp && !ips.includes(n.lanIp)) ips.push(n.lanIp);
    console.log(`ip:         ${ips.length ? ips.join(', ') : 'unknown'}`);
    if (n.wifiRssi != null) console.log(`wifi signal: ${n.wifiRssi} dBm`);
  },

  async system() {
    const s = await cmd('system');
    console.log(`device:    ${[s.manufacturer, s.model].filter(Boolean).join(' ')}`);
    console.log(`android:   ${s.androidVersion} (API ${s.sdk})`);
    console.log(`uptime:    ${fmtDuration(s.uptimeMs)}`);
    console.log(`memory:    ${formatSize(s.ramAvail)} free of ${formatSize(s.ramTotal)}`);
    console.log(`storage:   ${formatSize(s.storage?.sharedFree)} free of ${formatSize(s.storage?.sharedTotal)}`);
    console.log(`display:   ${s.display?.width} x ${s.display?.height} @ ${s.display?.refreshRate} Hz`);
    if (s.battery) console.log(`battery:   ${s.battery.level}%${s.battery.charging ? ' (charging)' : ''}`);
    if (s.network) {
      console.log(`network:   ${s.network.type}${s.network.ip?.length ? ` · ${s.network.ip.join(', ')}` : ''}`);
    }
  },

  async screen(args) {
    const sub = (args[0] || 'open').toLowerCase();
    if (sub === 'start' || sub === 'open') {
      const width = Number(args[1]) || 720;
      const fps = Number(args[2]) || 30;
      const quality = Number(args[3]) || 70;
      const status = await cmd('screen_start', { width, fps, quality }, 120000);
      state.screen = { width: status.width || width, fps: status.fps || fps, quality: status.quality || quality };
      ok(`screen sharing ${status.running ? 'running' : 'starting'} · ${state.screen.width}px · ${state.screen.fps} fps`);
      if (sub === 'open') openScreenWindow();
      return;
    }
    if (sub === 'stop' || sub === 'close') {
      await cmd('screen_stop');
      ok('screen sharing stopped');
      return;
    }
    if (sub === 'status') {
      const status = await cmd('screen_status');
      console.log(`running:       ${status.running ? 'yes' : 'no'}`);
      if (status.running) {
        console.log(`stream:        ${status.width} x ${status.height} (screen ${status.screenWidth} x ${status.screenHeight})`);
        console.log(`fps / quality: ${status.fps} / ${status.quality}`);
      }
      console.log(`remote control:${status.accessibility ? ' enabled' : ' disabled — enable PhoneLink under Android Settings > Accessibility'}`);
      return;
    }
    if (sub === 'screenshot') {
      const session = await negotiateScreenE2E();
      let response = null;
      for (let attempt = 0; attempt < 10; attempt += 1) {
        response = await serverRequest('screen_frame_get');
        if (response.ok) break;
        if (!/waiting for the first encrypted frame/.test(response.err || '')) break;
        await new Promise((r) => setTimeout(r, 300));
      }
      if (!response?.ok) throw new Error(response?.err || 'no screen frame available');
      const dest = path.resolve(args[1] || path.join(os.homedir(), 'Pictures', `phonelink-${Date.now()}.jpg`));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, await decryptScreenFrame(session, response.frame));
      state.ws?.send(JSON.stringify({ t: 'subscribe_screen', deviceId: null }));
      ok(`saved ${dest} (${response.frame.width} x ${response.frame.height})`);
      return;
    }
    if (sub === 'keyframe') {
      const r = await cmd('screen_keyframe');
      ok(`keyframe requested (${r?.result || 'ok'})`);
      return;
    }
    if (sub === 'resolution' || sub === 'fps' || sub === 'quality') {
      const value = args[1];
      if (!value) throw new Error(`usage: screen ${sub} <value>`);
      await applyScreenOptions(sub, value);
      return;
    }
    throw new Error('usage: screen <open|start|stop|status|screenshot|keyframe|resolution|fps|quality>');
  },

  async tap(args) {
    const x = Number(args[0]);
    const y = Number(args[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('usage: tap <x> <y>');
    await cmd('tap', { x, y, normalized: false });
    ok(`tapped ${x}, ${y}`);
  },

  async swipe(args) {
    const [x1, y1, x2, y2] = args.slice(0, 4).map(Number);
    if (![x1, y1, x2, y2].every(Number.isFinite)) {
      throw new Error('usage: swipe <x1> <y1> <x2> <y2> [duration-ms]');
    }
    const durationMs = Number(args[4]) || 300;
    await cmd('swipe', { x1, y1, x2, y2, durationMs, normalized: false });
    ok(`swiped ${x1},${y1} → ${x2},${y2}`);
  },

  async scroll(args) {
    const x = Number(args[0]);
    const y = Number(args[1]);
    const dirRaw = (args[2] || 'down').toLowerCase();
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('usage: scroll <x> <y> [up|down|left|right]');
    const dirMap = { up: -1, down: 1, left: 2, right: 3 };
    const direction = dirMap[dirRaw];
    if (direction === undefined) throw new Error('direction must be up, down, left, or right');
    await cmd('scroll', { x, y, direction, normalized: false });
    ok(`scrolled ${dirRaw} at ${x},${y}`);
  },

  async type(args) {
    const text = args.join(' ');
    if (!text) throw new Error('usage: type <text>');
    await cmd('text', { text }, 20000);
    ok(`typed ${text.length} characters on the phone`);
  },

  async search(args) {
    const text = args.join(' ');
    if (!text) throw new Error('usage: search <text>');
    await cmd('search', { text }, 20000);
    ok(`typed ${text.length} characters into the phone search box`);
  },

  async key(args) {
    const value = (args[0] || '').toLowerCase();
    if (!value) throw new Error('usage: key <name|code>');
    const code = /^\d+$/.test(value) ? Number(value) : KEY_CODES[value];
    if (code !== undefined) {
      await cmd('key_code', { code });
      ok(`sent key ${value} (${code})`);
      return;
    }
    if (['quicksettings', 'lock'].includes(value)) {
      await cmd('key', { name: value });
      ok(`sent ${value}`);
      return;
    }
    throw new Error(`unknown key "${value}"`);
  },

  async locate(args) {
    const mode = (args[0] || 'current').toLowerCase();
    if (mode === 'on' || mode === 'enable') {
      const res = await cmd('location_on', { lock: true }, 60000);
      if (res.result === 'applied' || res.enabled === true) {
        ok(`location on via ${res.method || 'device policy'}${res.locked ? ' (locked on)' : ''}`);
      } else {
        fail(`location on failed: ${res.reason || res.error || 'unknown error'}`);
        return;
      }
      if (res.location && typeof res.location.latitude === 'number') {
        console.log(`location:   ${formatCoords(res.location.latitude, res.location.longitude)}`);
        console.log(`accuracy:   ±${Math.round(res.location.accuracy ?? 0)} m`);
        console.log(`map:        ${res.location.maps?.open || ''}`);
      }
      return;
    }
    if (mode === 'off' || mode === 'disable') {
      const res = await cmd('location_off');
      if (res.result === 'applied' || res.enabled === false) ok(`location off via ${res.method || 'device policy'}`);
      else fail(`location off failed: ${res.reason || res.error || 'unknown error'}`);
      return;
    }
    if (mode === 'status') {
      const res = await cmd('location_status');
      console.log(`location:   ${res.enabled ? 'on' : 'off'}`);
      console.log(`permission: ${res.permission ? 'granted' : 'missing'}`);
      console.log(`owner:      ${res.deviceOwner ? 'device owner' : 'not device owner'}`);
      return;
    }
    if (mode === 'history' || mode === 'final5') {
      const limit = Number(args[1]) || 5;
      const res = await httpRequest('GET', `/api/devices/${encodeURIComponent(state.activeDeviceId)}/locations?limit=${limit}`);
      if (!res.locations.length) {
        console.log('no locations recorded yet');
        return;
      }
      res.locations.forEach((loc, i) => {
        console.log(`${i + 1}. ${formatCoords(loc.latitude, loc.longitude)}  ±${Math.round(loc.accuracy ?? 0)}m  ${fmtTime(loc.recordedAt)}  ${loc.maps?.open || ''}`);
      });
      return;
    }
    if (mode === 'live') {
      const count = Math.max(1, Math.min(20, Number(args[1]) || 5));
      for (let i = 0; i < count; i += 1) {
        const pos = await cmd('locate', { mode: 'current' }, 60000);
        console.log(`${formatCoords(pos.latitude, pos.longitude)}  ±${Math.round(pos.accuracy ?? 0)}m  ${new Date(pos.timestamp).toLocaleTimeString()}`);
        if (i < count - 1) await new Promise((r) => setTimeout(r, 2000));
      }
      return;
    }
    if (mode === 'last') {
      const pos = await cmd('locate', { mode: 'last' });
      console.log(`last known: ${formatCoords(pos.latitude, pos.longitude)}`);
      console.log(`accuracy:   ±${Math.round(pos.accuracy ?? 0)} m`);
      console.log(`when:       ${fmtTime(pos.capturedAt)} (${pos.source})`);
      console.log(`map:        ${pos.maps.open}`);
      return;
    }
    const pos = await cmd('locate', { mode: 'current' }, 60000);
    console.log(`location:   ${formatCoords(pos.latitude, pos.longitude)}`);
    console.log(`accuracy:   ±${Math.round(pos.accuracy ?? 0)} m`);
    if (pos.altitude != null) console.log(`altitude:   ${Math.round(pos.altitude)} m`);
    console.log(`map:        ${pos.maps.open}`);
  },

  async info() {
    const info = await cmd('info');
    console.log(`name:     ${info.name || info.model || '?'}`);
    console.log(`model:    ${info.model || '?'}`);
    console.log(`brand:    ${info.brand || '?'}`);
    console.log(`os:       ${info.os || '?'} ${info.osVersion || ''}`);
    console.log(`sdk:      ${info.sdk ?? '?'}`);
    console.log(`ip:       ${info.ip || 'unknown'}`);
    console.log(`uptime:   ${fmtDuration(info.uptimeMs)}`);
  },

  async lock() {
    await cmd('lock');
    ok('screen locked');
  },

  async unlock(args) {
    const pin = args[0];
    if (!pin) throw new Error('usage: unlock <pin>');
    const res = await cmd('unlock', { pin }, 45000);
    if (res?.result === 'already-unlocked') {
      ok('screen is already unlocked');
      return;
    }
    if (res?.result === 'unlocked') {
      ok(`screen unlocked (${res.method || 'accessibility'})`);
      return;
    }
    throw new Error(res?.reason || `unlock failed (${res?.result || 'unknown'})`);
  },

  async shutdown() {
    const res = await cmd('shutdown');
    ok(`shutdown triggered (${res?.method || 'requested'})`);
  },

  async restart() {
    const res = await cmd('reboot');
    ok(`restart triggered (${res?.method || 'requested'})`);
  },

  async 'set-pin'(args) {
    const pin = args[0];
    if (!pin) throw new Error('usage: set-pin <newPinOrPassword>');
    const res = await cmd('set_lock_password', { password: pin });
    ok(`screen lock updated (${res?.method || 'applied'})`);
  },

  async 'lock-password'(args) {
    const pin = args[0] || '';
    const res = await cmd('lock_password_changes', {
      minLength: 6,
      pinOnly: true,
      password: pin,
    });
    if (res?.passwordChangesLocked) {
      ok(`screen locked; password changes blocked (${res.method || 'dpm'})`);
    } else {
      ok(`screen locked; password policy applied${res?.warning ? ` — ${res.warning}` : ''}`);
    }
  },

  async 'unlock-password'() {
    const res = await cmd('unlock_password_changes');
    if (res?.passwordChangesLocked) {
      throw new Error(res?.warning || 'password is still managed — Device Owner is required');
    }
    ok('password changes unlocked — the client can change the screen lock again');
  },

  async 'password-rules'(args) {
    const minLength = Number(args[0]) || 6;
    const pinOnly = args[1] !== 'alphanumeric';
    const res = await cmd('set_password_rules', {
      minLength,
      pinOnly,
      quality: pinOnly ? 'numeric' : 'alphanumeric',
    });
    ok(`password rules applied (minLength=${minLength}, pinOnly=${pinOnly}, method=${res?.method || 'dpm'})`);
  },

  async policy(args) {
    const sub = (args[0] || 'status').toLowerCase();
    if (sub === 'status' || sub === 'show') {
      const s = await cmd('dpc_status');
      console.log(`device owner:   ${s.deviceOwner ? 'yes' : 'no'}`);
      console.log(`device admin:   ${s.admin ? 'yes' : 'no'}`);
      console.log(`provisioned:    ${s.provisioned ? 'yes' : 'no'}`);
      console.log(`accessibility:  ${s.accessibilityPermitted ? 'permitted' : 'not permitted'}`);
      try {
        const acc = await cmd('dpc_accessibility_status');
        console.log(`acc active:   ${acc.active ? 'yes' : 'no'}`);
        console.log(`acc locked:   ${acc.locked ? 'yes (PhoneLink only)' : 'no'}`);
      } catch { /* older app without accessibility status */ }
      if (Array.isArray(s.permittedServices) && s.permittedServices.length) {
        console.log(`services:       ${s.permittedServices.join(', ')}`);
      }
      if (s.recoveryToken) console.log(`recovery token: ${s.recoveryToken}`);
      if (s.provisionCommand) console.log(`provision cmd:  ${s.provisionCommand}`);
      return;
    }
    if (sub === 'accessibility' || sub === 'access') {
      return accessibilityCommand(args.slice(1));
    }
    if (sub === 'restrictions' || sub === 'restrict') {
      const on = (args[1] || 'on').toLowerCase() !== 'off';
      const r = await cmd(on ? 'dpc_apply_restrictions' : 'dpc_clear_restrictions');
      ok(`restrictions ${on ? 'applied' : 'cleared'}${r?.result ? ` (${r.result})` : ''}`);
      return;
    }
    if (sub === 'install') {
      const arg = (args[1] || '').toLowerCase();
      if (!['on', 'off', 'allow', 'block', 'enable', 'disable'].includes(arg)) {
        throw new Error('usage: policy install <on|off>  (on=allow installs, off=block installs)');
      }
      const allow = ['on', 'allow', 'enable'].includes(arg);
      const r = await cmd('dpc_set_install_blocked', { blocked: !allow });
      if (r?.result === 'error') throw new Error(r.reason || 'failed to set install policy');
      ok(`app installs ${allow ? 'allowed' : 'blocked globally'}`);
      return;
    }
    if (sub === 'uninstall') {
      const arg = (args[1] || '').toLowerCase();
      if (!['on', 'off', 'allow', 'block', 'enable', 'disable'].includes(arg)) {
        throw new Error('usage: policy uninstall <on|off>  (on=allow uninstalls, off=block uninstalls globally; PhoneLink stays protected)');
      }
      const allow = ['on', 'allow', 'enable'].includes(arg);
      const r = await cmd('dpc_set_uninstall_blocked', { blocked: !allow });
      if (r?.result === 'error') throw new Error(r.reason || 'failed to set uninstall policy');
      ok(`app uninstalls ${allow ? 'allowed (PhoneLink still protected)' : 'blocked globally'}`);
      return;
    }
    if (sub === 'provision' || sub === 'provision-command') {
      const r = await cmd('dpc_provision_command');
      console.log(r.command);
      return;
    }
    if (sub === 'audit' || sub === 'logs') {
      const r = await cmd('dpc_audit_logs');
      const logs = r.logs || [];
      if (!logs.length) {
        console.log('no audit entries');
        return;
      }
      for (const line of logs) console.log(line);
      return;
    }
    if (sub === 'complexity') {
      const level = (args[1] || 'medium').toLowerCase();
      const map = { none: 0, low: 0x10000, medium: 0x20000, high: 0x30000 };
      const value = map[level];
      if (value === undefined) throw new Error('usage: policy complexity <none|low|medium|high>');
      const r = await cmd('dpc_set_password_complexity', { complexity: value });
      ok(`password complexity → ${level}${r?.reason ? ` (${r.reason})` : ''}`);
      return;
    }
    if (sub === 'min-length' || sub === 'minlength') {
      const n = Number(args[1]);
      if (!Number.isFinite(n) || n < 1 || n > 16) throw new Error('usage: policy min-length <1-16>');
      await cmd('dpc_set_min_password_length', { length: n });
      ok(`password minimum length → ${n}`);
      return;
    }
    if (sub === 'unenroll') {
      const token = args[1];
      if (!token) throw new Error('usage: policy unenroll <recoveryToken>');
      const r = await cmd('dpc_unenroll', { recoveryToken: token });
      ok(`device owner unenrolled${r?.result ? ` (${r.result})` : ''}`);
      return;
    }
    throw new Error(`unknown policy subcommand: ${sub} (try: status, accessibility [status|on|off|block|allow], restrictions [on|off], install <on|off>, uninstall <on|off>, provision, audit, complexity <level>, min-length <n>, unenroll <token>)`);
  },

  async accessibility(args) {
    return accessibilityCommand(args);
  },

  async 'storage-grant'() {
    const r = await cmd('storage_grant');
    ok(`storage permissions ${r?.result || 'granted'}`);
  },

  async vibrate() {
    await cmd('vibrate');
    ok('phone vibrating — use "vibrate-stop" to cancel');
  },

  async 'vibrate-stop'() {
    await cmd('vibrate_stop');
    ok('vibration stopped');
  },

  async wipe(args) {
    const confirmPassword = args[0];
    if (!confirmPassword) throw new Error('usage: wipe <yourAdminPassword>');
    await cmd('wipe_data', { wipeExternal: false }, 30000, { confirmPassword });
    ok('wipe command dispatched');
  },

  async ring() {
    await cmd('ring');
    ok('phone is ringing — use "stop" to cancel');
  },

  async stop() {
    await cmd('ring_stop');
    ok('stopped');
  },

  async mute() {
    await cmd('audio_mute', { mute: true });
    ok('media audio muted');
  },

  async unmute() {
    await cmd('audio_mute', { mute: false });
    ok('media audio unmuted');
  },

  async volume(args) {
    const v = args[0];
    if (v === undefined) throw new Error('usage: volume <0-100>');
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error('volume must be 0–100');
    const res = await cmd('audio_volume', { volume: n });
    ok(`volume set to ${res.level}/${res.max}`);
  },

  async 'vol+'(args) {
    const steps = Math.min(15, Math.max(1, Number(args[0]) || 1));
    const res = await cmd('audio_volume_step', { step: steps });
    ok(`volume up → ${res.level}/${res.max}`);
  },

  async 'vol-'(args) {
    const steps = Math.min(15, Math.max(1, Number(args[0]) || 1));
    const res = await cmd('audio_volume_step', { step: -steps });
    ok(`volume down → ${res.level}/${res.max}`);
  },

  async clip(args) {
    if (args.length === 0) {
      const data = await cmd('clipboard_get');
      process.stdout.write(data.text ?? '');
      process.stdout.write('\n');
    } else {
      await cmd('clipboard_set', { text: args.join(' ') });
      ok('clipboard set on phone');
    }
  },

  async toast(args) {
    const message = args.join(' ');
    if (!message) throw new Error('usage: toast <message>');
    const result = await cmd('toast', { message });
    const seconds = Math.round((result?.durationMs ?? 3500) / 1000);
    ok(`toast shown on phone for ${seconds}s`);
  },

  async open(args) {
    const url = args[0];
    if (!url) throw new Error('usage: open <url>');
    await cmd('open_url', { url });
    ok(`opened ${url}`);
  },

  async push(args) {
    const file = args[0];
    if (!file) {
      throw new Error('usage: push <file.apk> [--name N] [--package P] [--version-name V] [--version-code N] [--min-sdk N] [--notes T] [--target owner|platform|shared] [--share-with <emails|ids>]');
    }
    const filePath = path.resolve(file);
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch {
      throw new Error(`file not found: ${file}`);
    }
    if (!stat.isFile()) throw new Error(`not a file: ${file}`);
    if (!opts.token) throw new Error('not logged in — run "phonelink login <email> <password>" first');

    let me = {};
    try {
      me = await httpRequest('GET', '/api/auth/me');
    } catch (e) {
      if (e.statusCode === 401) throw new Error('session expired — run "phonelink login <email> <password>" again');
      throw e;
    }
    const isTopAdmin = me.role === 'top_admin';
    const target = String(opts.push.target || 'owner').toLowerCase();
    if (!['owner', 'platform', 'shared'].includes(target)) {
      throw new Error(`--target must be owner, platform or shared (got "${target}")`);
    }
    if (target !== 'owner' && !isTopAdmin) {
      throw new Error('only the Top Admin can publish platform-wide or to selected administrators (--target platform|shared)');
    }

    let shareUserIds = '';
    if (target === 'shared') {
      const wanted = opts.push.shareWith.split(',').map((s) => s.trim()).filter(Boolean);
      if (!wanted.length) throw new Error('--target shared requires --share-with <email|userId,...>');
      const { users } = await httpRequest('GET', '/api/top-admin/users');
      const byEmail = new Map((users || []).map((u) => [String(u.email).toLowerCase(), u.id]));
      const ids = new Set((users || []).map((u) => u.id));
      const resolved = [];
      const unknown = [];
      for (const w of wanted) {
        if (ids.has(w)) resolved.push(w);
        else if (byEmail.has(w.toLowerCase())) resolved.push(byEmail.get(w.toLowerCase()));
        else unknown.push(w);
      }
      if (unknown.length) throw new Error(`unknown administrator(s): ${unknown.join(', ')}`);
      shareUserIds = [...new Set(resolved)].join(',');
    }

    const params = {
      name: opts.push.name || undefined,
      packageName: opts.push.packageName || undefined,
      versionName: opts.push.versionName || undefined,
      versionCode: opts.push.versionCode || undefined,
      minSdk: opts.push.minSdk || undefined,
      releaseNotes: opts.push.notes || undefined,
      visibility: target !== 'owner' ? target : undefined,
      userIds: shareUserIds || undefined,
    };
    if (!opts.json) {
      console.log(`pushing ${path.basename(filePath)} (${formatSize(stat.size)}) to ${opts.host}:${opts.port} as ${me.email || 'signed-in user'}…`);
    }
    let res;
    try {
      res = await httpUpload('/api/apps/upload', filePath, params);
    } catch (e) {
      if (e.statusCode === 401) throw new Error('session expired — run "phonelink login <email> <password>" again');
      if (e.statusCode === 409) throw new Error(`${e.message} — bump the version code and retry`);
      throw e;
    }
    const app = res.app || {};
    const version = res.version || {};
    ok(`pushed ${app.name || 'application'} (${app.packageName || ''}) ${version.versionName || ''} (${version.versionCode ?? ''}) — sha256 ${String(version.sha256 || '').slice(0, 12)}…, target: ${app.visibility || 'owner'}`);
  },

  async 'open-app'(args) {
    const packageName = args[0];
    if (!packageName) throw new Error('usage: open-app <packageName>  (requires PhoneLink agent 2.2.1+)');
    const result = await cmd('open_app', { packageName });
    ok(`opened ${result?.packageName || packageName}${result?.activity ? ` (${result.activity})` : ''}`);
  },

  async ls(args) {
    const target = resolvePath(args[0] || '.');
    const data = await cmd('fs_list', { path: target }, 20000);
    state.cwd = data.path;
    state.lastListing = data;
    for (const dir of data.dirs) {
      console.log(`${C.blue}${C.bold}d${C.reset}  ${C.blue}${dir.name}/${C.reset}`);
    }
    for (const file of data.files) {
      console.log(`-  ${String(file.name)}  ${C.dim}${formatSize(file.size)}  ${fmtTime(file.modified)}${C.reset}`);
    }
    console.log(`${C.dim}${data.dirs.length} folders, ${data.files.length} files${C.reset}`);
  },

  async cd(args) {
    if (!args[0]) {
      state.cwd = ROOT;
      saveSession({ cwd: ROOT });
      return;
    }
    const target = resolvePath(args[0]);
    const stat = await cmd('fs_stat', { path: target });
    if (!stat || !stat.isDir) throw new Error(`not a directory: ${target}`);
    state.cwd = stat.path;
    saveSession({ cwd: stat.path });
  },

  pwd() {
    console.log(state.cwd);
  },

  async cat(args) {
    const target = resolvePath(args[0]);
    if (!target) throw new Error('usage: cat <file>');
    const data = await cmd('fs_read', { path: target, maxBytes: 262144 }, 20000);
    if (data.truncated) fail(`(truncated, total ${formatSize(data.total)})`);
    process.stdout.write(data.text);
    if (!data.text.endsWith('\n')) process.stdout.write('\n');
  },

  async download(args) {
    const target = resolvePath(args[0]);
    if (!target) throw new Error('usage: download <file> [dest]');
    const stat = await cmd('fs_stat', { path: target });
    if (!stat || stat.isDir) throw new Error(`not a file: ${target}`);
    const dest = args[1] || path.join(os.homedir(), 'Downloads', stat.name);
    const finalDest = path.extname(dest) ? dest : dest + (path.extname(stat.name) || '');
    fs.mkdirSync(path.dirname(finalDest), { recursive: true });
    const fd = fs.openSync(finalDest, 'w');
    try {
      await downloadToFd(stat.path, fd, (offset, total) => {
        process.stdout.write(`\r${C.dim}downloading ${formatSize(offset)} / ${formatSize(total)}${C.reset}`);
      });
    } finally {
      fs.closeSync(fd);
    }
    process.stdout.write('\n');
    ok(`saved ${finalDest}`);
  },

  async play(args) {
    const target = resolvePath(args[0]);
    if (!target) throw new Error('usage: play <file>');
    const stat = await cmd('fs_stat', { path: target });
    if (!stat || stat.isDir) throw new Error(`not a file: ${target}`);
    const ext = path.extname(stat.name).toLowerCase();
    const videoExts = ['.mp4', '.mkv', '.webm', '.mov', '.avi', '.flv', '.m4v', '.3gp'];
    if (!videoExts.includes(ext)) {
      console.log(`${C.yellow}Warning: ${ext} may not be a video file${C.reset}`);
    }
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phonelink-play-'));
    const tmpFile = path.join(tmpDir, stat.name);
    const fd = fs.openSync(tmpFile, 'w');
    try {
      await downloadToFd(stat.path, fd, (offset, total) => {
        process.stdout.write(`\r${C.dim}buffering ${formatSize(offset)} / ${formatSize(total)}${C.reset}`);
      });
    } finally {
      fs.closeSync(fd);
    }
    process.stdout.write('\n');
    ok(`buffered ${formatSize(stat.total)}, launching mpv...`);
    const { spawn } = require('child_process');
    const mpv = spawn('mpv', [tmpFile], { stdio: 'inherit' });
    mpv.on('close', () => {
      try { fs.rmSync(tmpDir, { recursive: true }); } catch {}
    });
    mpv.on('error', (err) => {
      fail(`mpv not found: ${err.message}`);
      try { fs.rmSync(tmpDir, { recursive: true }); } catch {}
    });
  },

  async upload(args) {
    const local = args[0];
    if (!local) throw new Error('usage: upload <local-file> [remote-name]');
    const abs = path.resolve(local);
    const data = fs.readFileSync(abs);
    const remote = resolvePath(args[1] || path.basename(abs));
    const chunkSize = 524288;
    let append = false;
    for (let offset = 0; offset < data.length || offset === 0; offset += chunkSize) {
      const slice = data.subarray(offset, Math.min(offset + chunkSize, data.length));
      await cmd('fs_write', { path: remote, b64: slice.toString('base64'), append }, 60000);
      append = true;
      process.stdout.write(`\r${C.dim}uploading ${formatSize(Math.min(offset + chunkSize, data.length))} / ${formatSize(data.length)}${C.reset}`);
      if (offset + chunkSize >= data.length) break;
    }
    process.stdout.write('\n');
    ok(`uploaded ${remote}`);
  },

  async mkdir(args) {
    const target = resolvePath(args[0]);
    if (!target) throw new Error('usage: mkdir <name>');
    await cmd('fs_mkdir', { path: target });
    ok(`created ${target}`);
  },

  async rm(args) {
    const target = resolvePath(args[0]);
    if (!target) throw new Error('usage: rm <path>');
    await cmd('fs_delete', { path: target }, 30000);
    ok(`deleted ${target}`);
  },

  async mv(args) {
    const target = resolvePath(args[0]);
    if (!args[0] || !args[1]) throw new Error('usage: mv <path> <new-name>');
    await cmd('fs_rename', { path: target, newName: args[1] }, 30000);
    ok('renamed');
  },

  grants() {
    return cmd('admin_status').then((g) => {
      console.log(`device admin:     ${g.admin ? 'granted' : 'not granted'}`);
      console.log(`device owner:     ${g.deviceOwner ? 'yes' : 'no'}`);
      console.log(`all-files access: ${g.storage ? 'granted' : 'not granted'}`);
      console.log(`accessibility:    ${g.accessibility ? 'enabled' : 'disabled'}`);
      if (g.location !== undefined) console.log(`location:         ${g.location ? 'granted' : 'not granted'}`);
      if (g.backgroundLocation !== undefined) console.log(`background loc:   ${g.backgroundLocation ? 'granted' : 'not granted'}`);
      if (g.batteryUnrestricted !== undefined) console.log(`battery:          ${g.batteryUnrestricted ? 'unrestricted' : 'optimized'}`);
    });
  },

  clear() {
    process.stdout.write('\x1b[2J\x1b[H');
  },

  help() {
    printHelp();
  },
};

const ALIASES = { quit: 'exit', ll: 'ls', dir: 'ls', clipboard: 'clip', curl: 'cat', 'find-phone': 'ring', find: 'ring', pair: 'claim', dpc: 'policy', access: 'accessibility', vib: 'vibrate', unfreeze: 'unlock-password', openapp: 'open-app' };

function openScreenWindow() {
  const deviceId = state.activeDeviceId;
  if (!deviceId) {
    console.log('select a device first: phonelink use <device-id>');
    return;
  }
  const proto = opts.tls ? 'https' : 'http';
  // Production serves web + API on one origin (443); plain-HTTP dev relays
  // serve the console on 4173 while the relay itself is on 7842.
  const webPort = opts.webPort || (opts.tls ? opts.port : (opts.port === DEFAULT_PORT ? 4173 : opts.port));
  const url = `${proto}://${opts.host}:${webPort}/console/devices/${encodeURIComponent(deviceId)}/mirror`;
  console.log(`opening screen mirror: ${url}`);
  const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    const child = spawn(opener, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => console.log(`open this in a browser: ${url}`));
    child.unref();
  } catch {
    console.log(`open this in a browser: ${url}`);
  }
}

async function applyScreenOptions(kind, raw) {
  const status = await cmd('screen_status');
  if (!status.running) throw new Error('screen sharing is not running');
  const next = {
    width: status.width || state.screen.width,
    fps: status.fps || state.screen.fps,
    quality: status.quality || state.screen.quality,
  };
  if (kind === 'resolution') next.width = Number(raw);
  else if (kind === 'fps') next.fps = Number(raw);
  else {
    const levels = { low: 45, medium: 70, high: 90 };
    next.quality = levels[raw] || Number(raw);
  }
  const result = await cmd('screen_options', next);
  state.screen = { width: result.width, fps: result.fps, quality: result.quality };
  ok(`screen is now ${result.width}px · ${result.fps} fps · quality ${result.quality}`);
}

function resolvePath(arg) {
  if (!arg || arg === '.') return state.cwd;
  if (arg === '~') return ROOT;
  if (arg === '..') return state.cwd === ROOT ? ROOT : path.posix.dirname(state.cwd);
  if (arg.startsWith('/')) return arg;
  if (arg.startsWith('./')) return `${state.cwd}/${arg.slice(2)}`;
  if (state.lastListing) {
    const match = [...state.lastListing.dirs, ...state.lastListing.files].find((e) => e.name === arg);
    if (match) return match.path;
  }
  return `${state.cwd}/${arg}`;
}

function printHelp() {
  console.log(`PhoneLink v2 CLI

  Server: resolved per run — --host/--port flag, then PHONELINK_HOST/PHONELINK_PORT,
  then the address saved at login, then https://${DEFAULT_HOST}:${DEFAULT_SECURE_PORT}

  Flags:
    --host <host>   relay host (or --host=<host>); overrides env/session
    --port <port> / -p   relay port (or --port=<port>); default ${DEFAULT_SECURE_PORT} (production host) / ${DEFAULT_PORT} (custom --host)
    --web-port <port>   web console port for "screen open" (default: relay port over TLS, 4173 for plain-HTTP relays)
    --tls           use HTTPS/WSS (saved with the login session)
    --token <jwt>   auth token (overrides saved session)
    --email <e> / --password <p>   login credentials
    --device <id> / -d   active device id
    --json          machine-readable output
    --help / -h     show help

  Commands:
    login <email> <pw>          sign in and save session token
    logout                      clear saved session — login again to continue
    claim <pairingToken> [alias]  link a device using the token shown on the phone (alias: pair)
    devices                     list managed devices
    use <deviceId>       select active device
    status, ping, info, battery, grants, system, storage, memory, display, network
    locate [last|live|history|on|off|status]
    lock, unlock <pin>, shutdown, restart, set-pin <pin>, lock-password [pin], unlock-password, password-rules <minLen> [numeric|alphanumeric], wipe <adminPw>
    policy <status|accessibility [status|on|off|block|allow]|restrictions [on|off]|provision|audit|complexity <none|low|medium|high>|min-length <1-16>|unenroll <token>>   (alias: dpc)
    accessibility [status|on|off|block|allow]
    wake, ring, stop, vibrate, vibrate-stop, mute, unmute, volume <0-100>, vol+ [steps], vol- [steps], clip [text], toast <msg>, open <url>, open-app <packageName> (agent 2.2.1+)
    push <file.apk> [--name N] [--package P] [--version-name V] [--version-code N] [--min-sdk N] [--notes T] [--target owner|platform|shared] [--share-with <emails|ids>]   upload APK to your app library
    storage-grant
    screen <open|start|stop|status|screenshot|keyframe|resolution|fps|quality>
    tap <x> <y>, swipe <x1> <y1> <x2> <y2>, scroll <x> <y> [up|down|left|right], type <text>, search <text>, key <name|code>
    ls, cd, pwd, cat, download, upload, mkdir, rm, mv`);
}

function makeRl() {
  return readline.createInterface({ input: process.stdin, output: process.stdout, prompt: '' });
}

async function runLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return;
  const [raw, ...args] = trimmed.split(/\s+/);
  const name = (ALIASES[raw] || raw).toLowerCase();
  if (name === 'exit') {
    state.closing = true;
    rl.close();
    process.exit(0);
  }
  const handler = handlers[name];
  if (!handler) {
    fail(`unknown command: ${raw} (try "help")`);
    return;
  }
  try {
    await handler(args);
  } catch (e) {
    fail(`${name}: ${e.message}`);
  }
}

function prompt() {
  const link = state.phone ? `${C.green}online${C.reset}` : `${C.dim}offline${C.reset}`;
  process.stdout.write(`${link} ${C.blue}${state.cwd}${C.reset} ${C.bold}$${C.reset} `);
}

let rl;

async function interactive() {
  rl = makeRl();
  prompt();
  rl.on('line', (line) => {
    void (async () => {
      await runLine(line);
      if (!state.closing) prompt();
    })();
  });
  rl.on('SIGINT', () => process.exit(0));
}

async function oneShotRun() {
  const [name, ...rest] = commandArgs;
  const resolved = ALIASES[name.toLowerCase()] || name.toLowerCase();
  const handler = handlers[resolved];
  if (!handler) {
    fail(`unknown command: ${name}`);
    process.exit(2);
  }
  try {
    await handler(rest);
    process.exit(0);
  } catch (e) {
    fail(`${resolved}: ${e.message}`);
    process.exit(1);
  }
}

(async () => {
  try {
    if (oneShot && commandArgs[0]?.toLowerCase() === 'login') {
      await handlers.login(commandArgs.slice(1));
      process.exit(0);
    }

    const session = loadSession();
    if (!opts.token && opts.email && opts.password) {
      const res = await httpRequest('POST', '/api/auth/login', { email: opts.email, password: opts.password }, '');
      opts.token = res.token;
    } else if (!opts.token && session.token) {
      opts.token = session.token;
    }
    if (!state.activeDeviceId && session.deviceId) {
      state.activeDeviceId = session.deviceId;
    }

    if (!opts.token) {
      throw new Error('authentication required — run "phonelink login <email> <password>" or pass --token');
    }

    await connect();
    await waitSnapshot();

    if (oneShot) await oneShotRun();
    else {
      console.log(`${C.dim}PhoneLink v2 CLI (${state.user?.email || 'admin'}) — ${opts.host}:${opts.port}${C.reset}`);
      await interactive();
    }
  } catch (e) {
    fail(e.message);
    process.exit(1);
  }
})();
