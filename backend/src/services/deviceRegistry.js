'use strict';

const { WebSocket } = require('ws');

const LOG_LIMIT = 400;

const deviceSockets = new Map();
const screenStreams = new Map();
const adminSockets = new Map();
const pairingSockets = new Map();
const recentLogs = [];
let nextSeq = 1;

function nextId() {
  const id = nextSeq;
  nextSeq += 1;
  return id;
}

function sendWs(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function getLiveDeviceSocket(deviceId) {
  const ws = deviceSockets.get(deviceId);
  return ws && ws.readyState === WebSocket.OPEN ? ws : null;
}

function broadcastToWatchers(adminId, payload) {
  for (const [ws, meta] of adminSockets.entries()) {
    if (meta.user.role === 'top_admin' || meta.user.id === adminId) {
      sendWs(ws, payload);
    }
  }
}

function sendWsBinary(ws, buf) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  // Latency guard: when the viewer socket is backed up, drop stale delta
  // frames (and eventually stale audio) instead of letting ws.send queue
  // seconds of media. Keyframes and codec config always go through so the
  // receiver resyncs at the next keyframe (<=1s away, or on demand via
  // screen_keyframe). The binary header
  // is plaintext JSON, so the relay can classify without decrypting.
  const pending = ws.bufferedAmount || 0;
  if (pending > 256 * 1024 && buf.length >= 3) {
    const kind = buf[0];
    if (kind === 1 || kind === 2) {
      try {
        const headerLen = buf.readUInt16BE(1);
        if (3 + headerLen <= buf.length) {
          const header = JSON.parse(buf.subarray(3, 3 + headerLen).toString('utf8'));
          if (kind === 1 && header.key !== true) return;
          if (kind === 2 && pending > 1024 * 1024) return;
        }
      } catch { /* unparsable header: fall through and send */ }
    }
  }
  ws.send(buf, { binary: true });
}

function broadcastToScreenWatchersBinary(deviceId, adminId, buf) {
  for (const [ws, meta] of adminSockets.entries()) {
    if (meta.user.role !== 'top_admin' && meta.user.id !== adminId) continue;
    if (meta.subscribedScreenDeviceId === deviceId) {
      sendWsBinary(ws, buf);
    }
  }
}

function broadcastToScreenWatchers(deviceId, adminId, payload) {
  for (const [ws, meta] of adminSockets.entries()) {
    if (meta.user.role !== 'top_admin' && meta.user.id !== adminId) continue;
    if (meta.subscribedScreenDeviceId === deviceId) {
      sendWs(ws, payload);
    }
  }
}

function pushLog(type, text, meta = {}) {
  const entry = {
    id: nextId(),
    at: Date.now(),
    type,
    text,
    deviceId: meta.deviceId || null,
    adminId: meta.adminId || null,
  };
  recentLogs.push(entry);
  if (recentLogs.length > LOG_LIMIT) {
    recentLogs.splice(0, recentLogs.length - LOG_LIMIT);
  }
  for (const [ws, client] of adminSockets.entries()) {
    if (
      client.user.role === 'top_admin' ||
      !meta.adminId ||
      client.user.id === meta.adminId
    ) {
      sendWs(ws, { t: 'log', entry });
    }
  }
  process.stdout.write(`[${new Date(entry.at).toLocaleTimeString()}] ${type}: ${text}\n`);
  return entry;
}

function getLogsForUser(user) {
  if (user.role === 'top_admin') return recentLogs;
  return recentLogs.filter((e) => !e.adminId || e.adminId === user.id);
}

function getScreenState(deviceId) {
  let state = screenStreams.get(deviceId);
  if (!state) {
    state = {
      ws: null,
      latestFrame: null,
      latestFrameEnc: null,
      e2eSessionId: null,
      h264: false,
      streaming: false,
      audioEnabled: false,
      sampleRate: 48000,
      channels: 2,
    };
    screenStreams.set(deviceId, state);
  }
  return state;
}

module.exports = {
  deviceSockets,
  screenStreams,
  adminSockets,
  pairingSockets,
  nextId,
  sendWs,
  sendWsBinary,
  getLiveDeviceSocket,
  broadcastToWatchers,
  broadcastToScreenWatchers,
  broadcastToScreenWatchersBinary,
  pushLog,
  getLogsForUser,
  getScreenState,
};
