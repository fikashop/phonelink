'use strict';

const { URL } = require('url');
const { WebSocketServer } = require('ws');
const { hashToken } = require('../auth/jwt');
const { resolveUserFromToken } = require('../auth/middleware');
const devicesRepo = require('../db/repositories/devicesRepo');
const pairingRepo = require('../db/repositories/pairingRepo');
const locationsRepo = require('../db/repositories/locationsRepo');
const registry = require('../services/deviceRegistry');
const dispatcher = require('../services/commandDispatcher');

function extractTokenFromWs(req, url) {
  const q = url.searchParams.get('token');
  if (q) return q;
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function attachPairingSocket(ws, url) {
  const pairingId = url.searchParams.get('pairingId') || '';
  const token = url.searchParams.get('token') || '';
  const session = pairingRepo.findById(pairingId);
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
    const issued = pairingRepo.consumeIssuedDeviceToken(session.id);
    if (issued) {
      const dev = devicesRepo.findById(session.device_id);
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

function attachDeviceSocket(ws, initialToken) {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  let deviceId = null;

  function bindDevice(token) {
    if (!token) return false;
    const row = devicesRepo.findByTokenHash(hashToken(token));
    if (!row) return false;

    const prev = registry.deviceSockets.get(row.id);
    if (prev && prev !== ws) {
      // Don't close or terminate the previous socket — just let it die on its own
      // via the heartbeat cycle. Closing it (even with terminate) causes the phone's
      // OkHttp to fire onFailure immediately, which schedules a reconnect in 2s,
      // which causes the server to terminate again — an infinite loop.
      // Simply replacing the registry pointer is enough; the old socket will be
      // cleaned up by the 15s heartbeat if it's truly dead.
    }

    deviceId = row.id;
    const wasAlreadyOnline = registry.deviceSockets.has(row.id);
    registry.deviceSockets.set(deviceId, ws);
    devicesRepo.setOnline(deviceId, true);
    const formatted = devicesRepo.formatDevice(devicesRepo.findById(deviceId));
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

  if (initialToken && !bindDevice(initialToken)) {
    ws.close(4001, 'invalid device token');
    return;
  }

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (!deviceId) {
      if (msg.t === 'auth' && typeof msg.token === 'string') {
        if (!bindDevice(msg.token)) {
          ws.close(4001, 'invalid device token');
        } else {
          registry.sendWs(ws, { t: 'auth_ok', deviceId });
        }
      }
      return;
    }

    const row = devicesRepo.findById(deviceId);
    if (!row) {
      ws.close(4001, 'device removed');
      return;
    }

    switch (msg.t) {
      case 'hello': {
        const updated = devicesRepo.updateHello(deviceId, {
          device: msg.device || {},
          ip: msg.ip || null,
          battery: msg.battery || null,
          grants: msg.grants || null,
          network: msg.network || null,
        });
        const formatted = devicesRepo.formatDevice(updated);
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
        devicesRepo.updateStatus(deviceId, {
          ip: msg.ip || null,
          battery: msg.battery || null,
          grants: msg.grants || null,
          network: msg.network || null,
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
      case 'location': {
        const saved = locationsRepo.recordLocation(deviceId, msg.location || msg);
        if (saved) {
          registry.broadcastToWatchers(row.admin_id, {
            t: 'device_location',
            deviceId,
            location: saved,
          });
        }
        break;
      }
      case 'res':
        dispatcher.handleDeviceResult(deviceId, msg);
        break;
      default:
        break;
    }
  });

  ws.on('close', () => {
    if (deviceId && registry.deviceSockets.get(deviceId) === ws) {
      // Grace period: if the device reconnects within 4s (rapid reconnect / server restart)
      // don't flap the online status in the UI.
      const gracePeriodMs = 4000;
      setTimeout(() => {
        // Only mark offline if this socket is still the one that closed (no reconnect happened)
        if (registry.deviceSockets.get(deviceId) !== ws) return;
        registry.deviceSockets.delete(deviceId);
        devicesRepo.setOnline(deviceId, false);
        const row = devicesRepo.findById(deviceId);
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
      }, gracePeriodMs);
    }
  });
  ws.on('error', () => undefined);
}

function attachScreenSocket(ws, url) {
  const token = extractTokenFromWs(null, url);
  const devRow = token ? devicesRepo.findByTokenHash(hashToken(token)) : null;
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

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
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
  });

  ws.on('close', () => {
    if (screen.ws === ws) {
      screen.ws = null;
      screen.streaming = false;
      screen.audioEnabled = false;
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

function attachAdminSocket(ws, user) {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  const meta = { user, subscribedScreenDeviceId: null };
  registry.adminSockets.set(ws, meta);

  const devices = devicesRepo.listForUser(user);
  registry.sendWs(ws, {
    t: 'devices_snapshot',
    user: { id: user.id, email: user.email, name: user.name, role: user.role },
    devices,
  });
  for (const entry of registry.getLogsForUser(user)) {
    registry.sendWs(ws, { t: 'log', entry });
  }

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.t === 'subscribe_screen') {
      const targetId = msg.deviceId ? String(msg.deviceId) : null;
      if (targetId) {
        const dev = devicesRepo.findById(targetId);
        if (!dev || (user.role !== 'top_admin' && dev.admin_id !== user.id)) {
          return;
        }
        meta.subscribedScreenDeviceId = targetId;
        const screen = registry.getScreenState(targetId);
        registry.sendWs(ws, {
          t: 'screen_state',
          deviceId: targetId,
          streaming: screen.streaming,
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

    if (msg.t === 'screen_frame_get') {
      const id = Number.isInteger(msg.id) ? msg.id : 0;
      const targetId = String(msg.deviceId || meta.subscribedScreenDeviceId || '');
      const dev = targetId ? devicesRepo.findById(targetId) : null;
      if (!dev || (user.role !== 'top_admin' && dev.admin_id !== user.id)) {
        registry.sendWs(ws, { t: 'screen_frame_get', id, ok: false, err: 'device not accessible' });
        return;
      }
      const screen = registry.getScreenState(targetId);
      if (screen.latestFrame) {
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
      dispatcher.dispatchFromAdminWs({ ws, user, msg });
    }
  });

  ws.on('close', () => {
    registry.adminSockets.delete(ws);
  });
  ws.on('error', () => undefined);
}

function attachWebSockets(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 });

  server.on('upgrade', (req, socket, head) => {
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
      const user = resolveUserFromToken(token);
      if (!user) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        attachAdminSocket(ws, user);
      });
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      if (pathname === '/ws/pairing') {
        attachPairingSocket(ws, url);
      } else if (pathname === '/ws/screen' || pathname === '/screen') {
        attachScreenSocket(ws, url);
      } else {
        const token = extractTokenFromWs(req, url);
        attachDeviceSocket(ws, token);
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
