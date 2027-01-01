'use strict';

const { URL } = require('url');
const { WebSocket, WebSocketServer } = require('ws');
const { hashToken } = require('../auth/jwt');
const { resolveUserFromToken } = require('../auth/middleware');
const devicesRepo = require('../db/repositories/devicesRepo');
const pairingRepo = require('../db/repositories/pairingRepo');
const locationsRepo = require('../db/repositories/locationsRepo');
const registry = require('../services/deviceRegistry');
const dispatcher = require('../services/commandDispatcher');

// Every open WebSocket for a device. A phone can transiently hold more than one
// socket (reconnect races, duplicate service starts). A device is online while
// at least one of these sockets is open, not merely while registry.deviceSockets
// points at a particular one.
const deviceConnectionSets = new Map(); // deviceId -> Set<WebSocket>

// Fast-path control ids are negative and monotonically decreasing; device
// results carrying them are dropped at the relay (fire-and-forget).
let fastControlSeq = 0;
const FAST_CONTROL_CMDS = new Set(['tap', 'swipe', 'scroll', 'key', 'key_code']);

function pruneSockets(deviceId) {
  const set = deviceConnectionSets.get(deviceId);
  if (!set) return null;
  for (const ws of set) {
    if (ws.readyState === WebSocket.CLOSED) set.delete(ws);
  }
  return set;
}

function openSocketsFor(deviceId) {
  const set = pruneSockets(deviceId);
  if (!set) return [];
  return [...set].filter((ws) => ws.readyState === WebSocket.OPEN);
}

function liveSocketFor(deviceId) {
  return openSocketsFor(deviceId)[0] || null;
}

function trackSocket(deviceId, ws) {
  let set = pruneSockets(deviceId);
  if (!set) {
    set = new Set();
    deviceConnectionSets.set(deviceId, set);
  }
  set.add(ws);
  // Point command routing at a live socket when the previous one is gone.
  const current = registry.deviceSockets.get(deviceId);
  if (!current || current.readyState !== WebSocket.OPEN) {
    registry.deviceSockets.set(deviceId, ws);
  }
  return set;
}

function extractTokenFromWs(req, url) {
  const q = url.searchParams.get('token');
  if (q) return q;
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

async function attachPairingSocket(ws, url) {
  const pairingId = url.searchParams.get('pairingId') || '';
  const token = url.searchParams.get('token') || '';
  const session = await pairingRepo.findById(pairingId);
  if (!session || session.token_hash !== hashToken(token)) {
    ws.close(4001, 'invalid pairing session');
    return;
  }
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });
  registry.pairingSockets.set(pairingId, ws);

  if (session.status === 'claimed') {
    const issued = await pairingRepo.consumeIssuedDeviceToken(session.id);
    if (issued) {
      const dev = await devicesRepo.findById(session.device_id);
      registry.sendWs(ws, {
        t: 'paired',
        deviceId: session.device_id,
        deviceToken: issued,
        adminId: session.claimed_by_user_id,
        adminEmail: dev?.admin_email || null,
      });
    }
  }

  ws.on('close', () => {
    if (registry.pairingSockets.get(pairingId) === ws) {
      registry.pairingSockets.delete(pairingId);
    }
  });
  ws.on('error', () => undefined);
}

async function attachDeviceSocket(ws, initialToken) {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  let deviceId = null;

  async function bindDevice(token) {
    if (!token) return false;
    const row = await devicesRepo.findByTokenHash(hashToken(token));
    if (!row) return false;

    // Determine online state from sockets that are actually open. Any lingering
    // closed socket left in the map must not make us think the device is online.
    const wasAlreadyOnline = openSocketsFor(row.id).length > 0;

    deviceId = row.id;
    trackSocket(deviceId, ws);
    registry.deviceSockets.set(deviceId, ws);
    await devicesRepo.setOnline(deviceId, true);
    const formatted = devicesRepo.formatDevice(await devicesRepo.findById(deviceId));
    // Only log and broadcast when transitioning from offline → online
    if (!wasAlreadyOnline) {
      registry.pushLog('phone', `device connected: ${formatted.alias || formatted.model || deviceId}`, {
        deviceId,
        adminId: row.admin_id,
      });
      registry.broadcastToWatchers(row.admin_id, {
        t: 'device_state',
        deviceId,
        online: true,
        device: formatted,
      });
    }
    return true;
  }

  async function onDeviceMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (!deviceId) {
      if (msg.t === 'auth' && typeof msg.token === 'string') {
        if (!await bindDevice(msg.token)) {
          ws.close(4001, 'invalid device token');
        } else {
          registry.sendWs(ws, { t: 'auth_ok', deviceId });
        }
      }
      return;
    }

    const row = await devicesRepo.findById(deviceId);
    if (!row) {
      ws.close(4001, 'device removed');
      return;
    }

    switch (msg.t) {
      case 'hello': {
        const wasOnline = openSocketsFor(deviceId).length > 0;
        trackSocket(deviceId, ws);
        registry.deviceSockets.set(deviceId, ws);
        const updated = await devicesRepo.updateHello(deviceId, {
          device: msg.device || {},
          ip: msg.ip || null,
          battery: msg.battery || null,
          grants: msg.grants || null,
          network: msg.network || null,
        });
        const formatted = devicesRepo.formatDevice(updated);
        if (!wasOnline) {
          registry.pushLog('phone', `device connected: ${formatted.alias || formatted.model || deviceId}`, {
            deviceId,
            adminId: row.admin_id,
          });
        }
        registry.broadcastToWatchers(row.admin_id, {
          t: 'device_state',
          deviceId,
          online: true,
          device: formatted,
        });
        registry.broadcastToWatchers(row.admin_id, {
          t: 'device_status',
          deviceId,
          battery: msg.battery,
          ip: msg.ip,
          grants: msg.grants,
          network: msg.network,
        });
        break;
      }
      case 'status': {
        const wasOnline = openSocketsFor(deviceId).length > 0;
        trackSocket(deviceId, ws);
        registry.deviceSockets.set(deviceId, ws);
        const updated = await devicesRepo.updateStatus(deviceId, {
          ip: msg.ip || null,
          battery: msg.battery || null,
          grants: msg.grants || null,
          network: msg.network || null,
        });
        if (!wasOnline) {
          const formatted = devicesRepo.formatDevice(updated);
          registry.pushLog('phone', `device connected: ${formatted.alias || formatted.model || deviceId}`, {
            deviceId,
            adminId: row.admin_id,
          });
          registry.broadcastToWatchers(row.admin_id, {
            t: 'device_state',
            deviceId,
            online: true,
            device: formatted,
          });
        }
        registry.broadcastToWatchers(row.admin_id, {
          t: 'device_status',
          deviceId,
          battery: msg.battery,
          ip: msg.ip,
          grants: msg.grants,
          network: msg.network,
        });
        break;
      }
      case 'location': {
        const saved = await locationsRepo.recordLocation(deviceId, msg.location || msg);
        if (saved) {
          registry.broadcastToWatchers(row.admin_id, {
            t: 'device_location',
            deviceId,
            location: saved,
          });
        }
        break;
      }
      case 'app_status': {
        await dispatcher.handleAppStatus(deviceId, msg);
        const status = typeof msg.status === 'string' ? msg.status.slice(0, 64) : '';
        if (status) {
          registry.broadcastToWatchers(row.admin_id, {
            t: 'app_status',
            deviceId,
            id: Number.isInteger(msg.id) ? msg.id : null,
            cmd: typeof msg.cmd === 'string' ? msg.cmd.slice(0, 64) : 'app_install',
            status,
            message: typeof msg.message === 'string' ? msg.message.slice(0, 500) : '',
            progress: Number.isFinite(Number(msg.progress)) ? Number(msg.progress) : null,
            packageName: typeof msg.packageName === 'string' ? msg.packageName.slice(0, 255) : '',
          });
        }
        break;
      }
      case 'res':
        // Negative ids are fast-path control messages: no log, no reply.
        if (!(typeof msg.id === 'number' && msg.id < 0)) {
          await dispatcher.handleDeviceResult(deviceId, msg);
        }
        break;
      default:
        break;
    }
  }

  // Serialize message handling per socket: with an async database, a later
  // message (e.g. a command result) must not overtake an earlier one still
  // awaiting its queries (e.g. an app_status progress update), or the older
  // handler could overwrite the newer state when it resumes.
  let deviceMessageChain = Promise.resolve();
  ws.on('message', (raw, isBinary) => {
    if (isBinary) {
      // Binary file-stream chunks (kind=4): [kind u8][headerLen u16be]
      // [header JSON][payload]. Forwarded synchronously by the dispatcher
      // (no DB work on the hot path), so they bypass the chain above.
      try {
        if (!deviceId) return;
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
        if (buf.length < 3 || buf[0] !== 4) return;
        const headerLen = buf.readUInt16BE(1);
        if (3 + headerLen > buf.length) return;
        const header = JSON.parse(buf.subarray(3, 3 + headerLen).toString('utf8'));
        if (typeof header.id !== 'number') return;
        dispatcher.handleDeviceBinaryChunk(deviceId, header, buf.subarray(3 + headerLen));
      } catch (err) {
        console.error('[ws] device binary message failed:', err.message);
      }
      return;
    }
    deviceMessageChain = deviceMessageChain
      .then(() => onDeviceMessage(raw))
      .catch((err) => console.error('[ws] device message failed:', err.message));
  });

  // Bind after the message handler is registered so a phone that sends its
  // hello immediately on connect cannot have it dropped while the (async)
  // token lookup runs.
  if (initialToken && !await bindDevice(initialToken)) {
    ws.close(4001, 'invalid device token');
    return;
  }

  ws.on('close', () => {
    if (!deviceId) return;
    const set = pruneSockets(deviceId);
    if (set) set.delete(ws);

    // If command routing still pointed at this socket, move it to another live
    // socket for the same device (there may be a newer connection still alive).
    if (registry.deviceSockets.get(deviceId) === ws) {
      const next = liveSocketFor(deviceId);
      if (next) registry.deviceSockets.set(deviceId, next);
      else registry.deviceSockets.delete(deviceId);
    }

    // Another socket for this device is still open — the device is still online.
    if (liveSocketFor(deviceId)) {
      devicesRepo.setOnline(deviceId, true).catch(() => {});
      return;
    }

    // Grace period: if the device reconnects within 4s (rapid reconnect / server
    // restart) don't flap the online status in the UI.
    const gracePeriodMs = 4000;
    setTimeout(async () => {
      try {
      // A reconnect or another live socket means the device never went offline.
      if (liveSocketFor(deviceId)) return;
      deviceConnectionSets.delete(deviceId);
      registry.deviceSockets.delete(deviceId);
      await devicesRepo.setOnline(deviceId, false);
      const row = await devicesRepo.findById(deviceId);
      if (row) {
        registry.pushLog('phone', `device disconnected: ${row.alias || row.model || deviceId}`, {
          deviceId,
          adminId: row.admin_id,
        });
        registry.broadcastToWatchers(row.admin_id, {
          t: 'device_state',
          deviceId,
          online: false,
          device: devicesRepo.formatDevice(row),
        });
      }
      } catch (err) {
        console.error('[ws] offline bookkeeping failed:', err.message);
      }
    }, gracePeriodMs);
  });
  ws.on('error', () => undefined);
}

async function attachScreenSocket(ws, url) {
  const token = extractTokenFromWs(null, url);
  // Buffer messages that arrive before the async token lookup completes;
  // the real handler is installed below once the device row is known.
  let screenMessageHandler = null;
  const earlyScreenMessages = [];
  ws.on('message', (raw, isBinary) => {
    if (screenMessageHandler) screenMessageHandler(raw, isBinary);
    else earlyScreenMessages.push([raw, isBinary]);
  });
  const devRow = token ? await devicesRepo.findByTokenHash(hashToken(token)) : null;
  if (!devRow) {
    ws.close(4001, 'invalid device token');
    return;
  }
  const deviceId = devRow.id;
  const adminId = devRow.admin_id;
  const screen = registry.getScreenState(deviceId);

  if (screen.ws && screen.ws !== ws) {
    try {
      screen.ws.close(1000, 'replaced by new screen stream');
    } catch {
      // ignore
    }
  }
  screen.ws = ws;
  screen.streaming = false;
  screen.audioEnabled = false;
  screen.latestFrameEnc = null;
  screen.e2eSessionId = null;
  screen.h264 = false;

  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  registry.pushLog('screen', `screen stream connected for ${devRow.alias || devRow.model || deviceId}`, {
    deviceId,
    adminId,
  });
  registry.broadcastToScreenWatchers(deviceId, adminId, {
    t: 'screen_state',
    deviceId,
    streaming: false,
  });

  screenMessageHandler = (raw, isBinary) => {
    // Binary media path (v2): [kind u8][headerLen u16be][header JSON][ciphertext].
    // The relay forwards the buffer untouched to subscribed watchers; it only
    // parses the tiny header to maintain screenshot/epoch state.
    if (isBinary) {
      try {
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
        if (buf.length < 3) return;
        const kind = buf[0];
        const headerLen = buf.readUInt16BE(1);
        if (kind !== 1 && kind !== 2 && kind !== 3) return;
        if (3 + headerLen > buf.length) return;
        const header = JSON.parse(buf.subarray(3, 3 + headerLen).toString('utf8'));
        if (typeof header.sessionId !== 'string' || !header.sessionId) return;
        screen.e2eSessionId = header.sessionId;
        const cipher = buf.subarray(3 + headerLen);
        if (kind === 3) {
          // H.264 codec config (SPS/PPS): relay only, never a screenshot frame.
          screen.h264 = true;
          screen.latestFrameEnc = null;
          registry.broadcastToScreenWatchersBinary(deviceId, adminId, buf);
          return;
        }
        if (kind === 1 && header.h264 === true) {
          // H.264 access unit: relay ciphertext untouched. Not stored as a
          // screenshot frame (single inter frames are not renderable alone).
          screen.h264 = true;
          screen.latestFrameEnc = null;
          if (!screen.streaming) {
            screen.streaming = true;
            registry.broadcastToScreenWatchers(deviceId, adminId, {
              t: 'screen_state', deviceId, streaming: true, encrypted: true, binary: true, h264: true,
            });
          }
          registry.broadcastToScreenWatchersBinary(deviceId, adminId, buf);
          return;
        }
        if (kind === 1) {
          screen.h264 = false;
          screen.latestFrameEnc = {
            width: Number(header.width) || 0,
            height: Number(header.height) || 0,
            at: Number(header.at) || Date.now(),
            seq: Number(header.seq) || 0,
            sessionId: header.sessionId,
            enc: 'aes-gcm-p256',
            iv: String(header.iv || ''),
            data: cipher.toString('base64'),
          };
          if (!screen.streaming) {
            screen.streaming = true;
            registry.broadcastToScreenWatchers(deviceId, adminId, {
              t: 'screen_state', deviceId, streaming: true, encrypted: true, binary: true,
            });
          }
        } else if (!screen.audioEnabled) {
          screen.audioEnabled = true;
          registry.broadcastToScreenWatchers(deviceId, adminId, {
            t: 'screen_audio_state', deviceId, enabled: true, encrypted: true, binary: true,
          });
        }
        registry.broadcastToScreenWatchersBinary(deviceId, adminId, buf);
      } catch {
        // Malformed binary packet: drop it, keep the stream alive.
      }
      return;
    }

    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    // End-to-end encrypted stream relay. The phone encrypts frames/audio
    // with a per-session AES key negotiated directly with the admin browser
    // (ECDH hello/ack forwarded below); the relay only forwards ciphertext.
    if (msg.t === 'e2e_ack' && typeof msg.pub === 'string' && msg.pub.length <= 256
      && typeof msg.sessionId === 'string' && msg.sessionId.length <= 128) {
      // Log once per epoch, not on every idempotent re-ack.
      if (screen.e2eSessionId !== msg.sessionId) {
        screen.e2eSessionId = msg.sessionId;
        registry.pushLog('screen_e2e', `encrypted stream negotiated for ${devRow.alias || devRow.model || deviceId}`, {
          deviceId,
          adminId,
        });
      }
      registry.broadcastToScreenWatchers(deviceId, adminId, {
        t: 'screen_e2e_ack',
        deviceId,
        sessionId: msg.sessionId,
        pub: msg.pub,
        enc: msg.enc || 'aes-gcm-p256',
      });
      return;
    }

    if (msg.t === 'frame_enc' && typeof msg.data === 'string' && typeof msg.iv === 'string'
      && typeof msg.sessionId === 'string') {
      const frame = {
        width: Number(msg.width) || 0,
        height: Number(msg.height) || 0,
        at: Number(msg.at) || Date.now(),
        seq: Number(msg.seq) || 0,
        sessionId: msg.sessionId,
        enc: 'aes-gcm-p256',
        iv: msg.iv,
        data: msg.data,
      };
      screen.latestFrameEnc = frame;
      if (!screen.streaming) {
        screen.streaming = true;
        registry.broadcastToScreenWatchers(deviceId, adminId, {
          t: 'screen_state',
          deviceId,
          streaming: true,
          encrypted: true,
        });
      }
      registry.broadcastToScreenWatchers(deviceId, adminId, {
        t: 'screen_frame_enc',
        deviceId,
        ...frame,
      });
      return;
    }

    if (msg.t === 'audio_enc' && typeof msg.data === 'string' && typeof msg.iv === 'string') {
      if (!screen.audioEnabled) {
        screen.audioEnabled = true;
        registry.broadcastToScreenWatchers(deviceId, adminId, {
          t: 'screen_audio_state',
          deviceId,
          enabled: true,
          encrypted: true,
        });
      }
      registry.broadcastToScreenWatchers(deviceId, adminId, {
        t: 'screen_audio_enc',
        deviceId,
        data: msg.data,
        iv: msg.iv,
        sessionId: typeof msg.sessionId === 'string' ? msg.sessionId : '',
        sampleRate: Number(msg.sampleRate) || 48000,
        channels: Number(msg.channels) || 2,
        seq: Number(msg.seq) || 0,
        at: Number(msg.at) || Date.now(),
      });
      return;
    }

    // Once an E2E session is negotiated on this stream, plaintext frames or
    // audio must never be relayed or cached again (defense in depth: the
    // phone already refuses to send them in E2E mode).
    if (screen.e2eSessionId && (msg.t === 'frame' || msg.t === 'audio')) {
      return;
    }

    if (msg.t === 'hello' && msg.audio === true) {
      screen.audioEnabled = true;
      screen.sampleRate = Number(msg.sampleRate) || 48000;
      screen.channels = Number(msg.channels) || 2;
      registry.broadcastToScreenWatchers(deviceId, adminId, {
        t: 'screen_audio_state',
        deviceId,
        enabled: true,
        sampleRate: screen.sampleRate,
        channels: screen.channels,
      });
      return;
    }

    if (msg.t === 'audio' && typeof msg.b64 === 'string') {
      if (!screen.audioEnabled) {
        screen.audioEnabled = true;
        registry.broadcastToScreenWatchers(deviceId, adminId, {
          t: 'screen_audio_state',
          deviceId,
          enabled: true,
        });
      }
      registry.broadcastToScreenWatchers(deviceId, adminId, {
        t: 'screen_audio',
        deviceId,
        b64: msg.b64,
        sampleRate: Number(msg.sampleRate) || 48000,
        channels: Number(msg.channels) || 2,
        encoding: msg.encoding || 'pcm16',
        seq: Number(msg.seq) || 0,
        at: Number(msg.at) || Date.now(),
      });
      return;
    }

    if (msg.t !== 'frame' || typeof msg.b64 !== 'string') return;
    const frame = {
      width: Number(msg.width) || 0,
      height: Number(msg.height) || 0,
      at: Number(msg.at) || Date.now(),
      b64: msg.b64,
    };
    screen.latestFrame = frame;
    if (!screen.streaming) {
      screen.streaming = true;
      registry.broadcastToScreenWatchers(deviceId, adminId, {
        t: 'screen_state',
        deviceId,
        streaming: true,
      });
    }
    registry.broadcastToScreenWatchers(deviceId, adminId, {
      t: 'screen_frame',
      deviceId,
      ...frame,
    });
  };
  for (const [raw, isBinary] of earlyScreenMessages) screenMessageHandler(raw, isBinary);
  earlyScreenMessages.length = 0;

  ws.on('close', () => {
    if (screen.ws === ws) {
      screen.ws = null;
      screen.streaming = false;
      screen.audioEnabled = false;
      screen.latestFrameEnc = null;
      screen.e2eSessionId = null;
      screen.h264 = false;
      registry.broadcastToScreenWatchers(deviceId, adminId, {
        t: 'screen_state',
        deviceId,
        streaming: false,
      });
      registry.broadcastToScreenWatchers(deviceId, adminId, {
        t: 'screen_audio_state',
        deviceId,
        enabled: false,
      });
    }
  });
  ws.on('error', () => undefined);
}

async function attachAdminSocket(ws, user) {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  const meta = { user, subscribedScreenDeviceId: null };
  registry.adminSockets.set(ws, meta);

  // Per-socket fast-control rate limit (token bucket, 120/s burst-refill).
  let controlTokens = 120;
  let controlRefilledAt = Date.now();
  const takeControlToken = () => {
    const now = Date.now();
    if (now - controlRefilledAt >= 1000) {
      controlTokens = 120;
      controlRefilledAt = now;
    }
    if (controlTokens <= 0) return false;
    controlTokens -= 1;
    return true;
  };

  async function onAdminMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.t === 'control') {
      // Fast path for gestures/keys: relay straight to the device socket,
      // skipping HTTP and command-log writes. Fire-and-forget.
      const cmdName = typeof msg.cmd === 'string' ? msg.cmd : '';
      const targetId = msg.deviceId ? String(msg.deviceId) : null;
      if (targetId && FAST_CONTROL_CMDS.has(cmdName) && takeControlToken()) {
        const dev = await devicesRepo.findById(targetId);
        if (dev && (user.role === 'top_admin' || dev.admin_id === user.id)) {
          const deviceWs = registry.getLiveDeviceSocket(targetId);
          if (deviceWs) {
            const rawArgs = msg.args && typeof msg.args === 'object' ? msg.args : {};
            const { cmd: resolvedCmd, args } = dispatcher.resolveCmd(cmdName, rawArgs);
            fastControlSeq -= 1;
            registry.sendWs(deviceWs, { t: 'cmd', id: fastControlSeq, cmd: resolvedCmd, args });
          }
        }
      }
      return;
    }

    if (msg.t === 'subscribe_screen') {
      const targetId = msg.deviceId ? String(msg.deviceId) : null;
      if (targetId) {
        const dev = await devicesRepo.findById(targetId);
        if (!dev || (user.role !== 'top_admin' && dev.admin_id !== user.id)) {
          return;
        }
        meta.subscribedScreenDeviceId = targetId;
        const screen = registry.getScreenState(targetId);
        registry.sendWs(ws, {
          t: 'screen_state',
          deviceId: targetId,
          streaming: screen.streaming,
          encrypted: Boolean(screen.latestFrameEnc || screen.h264),
          h264: Boolean(screen.h264),
        });
        registry.sendWs(ws, {
          t: 'screen_audio_state',
          deviceId: targetId,
          enabled: screen.audioEnabled,
          sampleRate: screen.sampleRate,
          channels: screen.channels,
        });
      } else {
        meta.subscribedScreenDeviceId = null;
      }
      return;
    }

    if (msg.t === 'screen_e2e_hello') {
      const targetId = String(msg.deviceId || meta.subscribedScreenDeviceId || '');
      const dev = targetId ? await devicesRepo.findById(targetId) : null;
      if (!dev || (user.role !== 'top_admin' && dev.admin_id !== user.id)) return;
      const sessionId = typeof msg.sessionId === 'string' ? msg.sessionId : '';
      const pub = typeof msg.pub === 'string' ? msg.pub : '';
      if (!sessionId || sessionId.length > 128 || !pub || pub.length > 256) return;
      const screen = registry.getScreenState(targetId);
      // A hello implies screen-subscription intent: set it here too so acks
      // reach this socket even if subscribe_screen was sent before the
      // admin socket finished connecting and got dropped.
      meta.subscribedScreenDeviceId = targetId;
      // A new handshake starts a fresh encrypted epoch: the previous
      // ciphertext (and any legacy plaintext) must not be served again.
      // A repeat hello for the SAME session+peer keeps the epoch (the phone
      // re-acks idempotently with its existing keypair).
      const sameEpoch = screen.e2eSessionId === sessionId;
      screen.e2eSessionId = sessionId;
      if (!sameEpoch) {
        screen.latestFrameEnc = null;
        screen.latestFrame = null;
      }
      registry.sendWs(screen.ws, {
        t: 'e2e_hello', deviceId: targetId, sessionId, pub, bin: msg.bin === true, h264: msg.h264 === true,
      });
      return;
    }

    if (msg.t === 'screen_frame_get') {
      const id = Number.isInteger(msg.id) ? msg.id : 0;
      const targetId = String(msg.deviceId || meta.subscribedScreenDeviceId || '');
      const dev = targetId ? await devicesRepo.findById(targetId) : null;
      if (!dev || (user.role !== 'top_admin' && dev.admin_id !== user.id)) {
        registry.sendWs(ws, { t: 'screen_frame_get', id, ok: false, err: 'device not accessible' });
        return;
      }
      const screen = registry.getScreenState(targetId);
      if (screen.latestFrameEnc) {
        registry.sendWs(ws, { t: 'screen_frame_get', id, deviceId: targetId, ok: true, frame: screen.latestFrameEnc });
      } else if (screen.h264) {
        registry.sendWs(ws, {
          t: 'screen_frame_get', id, deviceId: targetId, ok: false,
          err: 'H.264 stream active — use the browser screenshot button (canvas snapshot)',
        });
      } else if (screen.e2eSessionId) {
        registry.sendWs(ws, {
          t: 'screen_frame_get', id, deviceId: targetId, ok: false,
          err: 'encrypted stream negotiated — waiting for the first encrypted frame',
        });
      } else if (screen.latestFrame) {
        registry.sendWs(ws, { t: 'screen_frame_get', id, deviceId: targetId, ok: true, frame: screen.latestFrame });
      } else {
        registry.sendWs(ws, {
          t: 'screen_frame_get',
          id,
          deviceId: targetId,
          ok: false,
          err: 'no screen frame yet — start screen sharing first',
        });
      }
      return;
    }

    if (msg.t === 'cmd') {
      await dispatcher.dispatchFromAdminWs({ ws, user, msg });
    }
  }

  // Serialize per socket (see the device-socket note above).
  let adminMessageChain = Promise.resolve();
  ws.on('message', (raw) => {
    adminMessageChain = adminMessageChain
      .then(() => onAdminMessage(raw))
      .catch((err) => console.error('[ws] admin message failed:', err.message));
  });

  // Snapshot is sent after the message handler is registered so a client that
  // speaks immediately on connect cannot have its first messages dropped
  // while the (async) device list loads.
  const devices = await devicesRepo.listForUser(user);
  registry.sendWs(ws, {
    t: 'devices_snapshot',
    user: { id: user.id, email: user.email, name: user.name, role: user.role },
    devices,
  });
  for (const entry of registry.getLogsForUser(user)) {
    registry.sendWs(ws, { t: 'log', entry });
  }

  ws.on('close', () => {
    registry.adminSockets.delete(ws);
  });
  ws.on('error', () => undefined);
}

function attachWebSockets(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 });

  server.on('upgrade', async (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    const valid =
      pathname === '/ws/device' ||
      pathname === '/phone' ||
      pathname === '/ws/admin' ||
      pathname === '/dashboard' ||
      pathname === '/ws/screen' ||
      pathname === '/screen' ||
      pathname === '/ws/pairing';

    if (!valid) {
      socket.destroy();
      return;
    }

    if (pathname === '/ws/admin' || pathname === '/dashboard') {
      const token = extractTokenFromWs(req, url);
      let user = null;
      try {
        user = await resolveUserFromToken(token);
      } catch (err) {
        console.error('[ws] admin auth failed:', err.message);
      }
      if (!user) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        attachAdminSocket(ws, user).catch((err) => {
          console.error('[ws] admin socket failed:', err.message);
          try { ws.close(4001, 'socket init failed'); } catch { /* gone */ }
        });
      });
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      const fail = (err) => {
        console.error('[ws] socket init failed:', err.message);
        try { ws.close(4001, 'socket init failed'); } catch { /* gone */ }
      };
      if (pathname === '/ws/pairing') {
        attachPairingSocket(ws, url).catch(fail);
      } else if (pathname === '/ws/screen' || pathname === '/screen') {
        attachScreenSocket(ws, url).catch(fail);
      } else {
        const token = extractTokenFromWs(req, url);
        attachDeviceSocket(ws, token).catch(fail);
      }
    });
  });

  const HEARTBEAT_MS = 15_000;
  const interval = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        // ignore
      }
    }
  }, HEARTBEAT_MS);
  interval.unref?.();

  return wss;
}

module.exports = { attachWebSockets };
