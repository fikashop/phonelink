// PhoneLink Web Dashboard
const API_BASE = '';
const WS_BASE = (location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host;
const FS_ROOT = '/storage/emulated/0';

let token = localStorage.getItem('phonelink_token') || '';
let wsAdmin = null;
let wsReady = false;
let wsReconnectTimer = null;
let currentDeviceId = null;
let devices = [];
let isTopAdmin = false;
let currentTab = 'overview';
let filesCurrentPath = FS_ROOT;
let filesData = null;
let locationsData = [];
let logItems = [];
let screenConfig = { resolution: 720, fps: 8, quality: 70, audio: false };
let screenStreaming = false;
let uploading = false;

let cmdSeq = 1;
const pendingCommands = new Map();
let frameSeq = 1;
const pendingFrames = new Map();

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function showScreen(id) {
  $$('.screen').forEach((el) => el.classList.add('hidden'));
  $(`#${id}`).classList.remove('hidden');
}

function toast(message, type = 'info') {
  const container = $('#toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 220);
  }, type === 'error' ? 6000 : 3200);
}

function deviceName(d) {
  if (!d) return 'Device';
  return d.alias || d.model || d.name || d.id;
}

function normalizeDevice(raw) {
  const d = { ...(raw || {}) };
  d.isOnline = Boolean(d.isOnline ?? d.online);
  d.online = d.isOnline;
  d.lastSeenAt = d.lastSeenAt ?? d.lastSeen ?? null;
  d.osVersion = d.osVersion ?? d.androidVersion ?? null;
  d.sdk = d.sdk ?? d.sdkInt ?? null;
  let grants = d.grants;
  if (Array.isArray(grants)) {
    const map = {};
    grants.forEach((k) => { if (typeof k === 'string') map[k] = true; });
    grants = map;
  }
  d.grants = grants && typeof grants === 'object' ? grants : {};
  let battery = d.battery;
  if (typeof battery === 'number') {
    d.battery = { level: battery, charging: false };
  } else if (battery && typeof battery === 'object') {
    d.battery = { ...battery };
  } else {
    d.battery = null;
  }
  return d;
}

function upsertDevice(raw) {
  const device = normalizeDevice(raw);
  const idx = devices.findIndex((d) => d.id === device.id);
  if (idx >= 0) devices[idx] = { ...devices[idx], ...device };
  else devices.push(device);
  return device;
}

function getCurrentDevice() {
  return devices.find((d) => d.id === currentDeviceId) || null;
}

function showTab(tab) {
  $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $$('.tab-pane').forEach((p) => {
    const active = p.id === `tab-${tab}`;
    p.classList.toggle('active', active);
    p.classList.toggle('hidden', !active);
  });
  currentTab = tab;
  if (!currentDeviceId) return;
  if (tab === 'files') refreshFiles();
  if (tab === 'location') loadLocations();
  if (tab === 'logs') loadLogs();
  if (tab === 'mirror') {
    sendAdmin({ t: 'subscribe_screen', deviceId: currentDeviceId });
  } else {
    sendAdmin({ t: 'subscribe_screen', deviceId: null });
  }
}

function showTopTab(tab) {
  $$('.top-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $$('.top-tab-pane').forEach((p) => {
    const active = p.id === `top-tab-${tab}`;
    p.classList.toggle('active', active);
    p.classList.toggle('hidden', !active);
  });
  if (tab === 'overview') loadTopOverview();
  if (tab === 'admins') loadTopAdmins();
  if (tab === 'devices') loadTopDevices();
  if (tab === 'audit') loadTopAudit();
}

function openModal(title, bodyHtml) {
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = bodyHtml;
  $('#modal').classList.remove('hidden');
}

function closeModal() {
  $('#modal').classList.add('hidden');
  $('#modal-body').innerHTML = '';
}

function openQrModal(qr, text, opts = {}) {
  const img = $('#qr-img');
  if (typeof qr === 'string' && qr.startsWith('data:')) {
    img.src = qr;
  } else {
    img.src = `https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=${encodeURIComponent(qr)}`;
  }
  $('#qr-modal-title').textContent = opts.title || 'Link New Client Phone';
  $('#qr-modal-hint').textContent =
    opts.hint || 'Open PhoneLink on the Client phone, grant permissions, and scan this QR code to link.';
  $('#qr-code-text').textContent = text || '';
  $('#qr-modal').classList.remove('hidden');
}

function closeQrModal() {
  $('#qr-modal').classList.add('hidden');
}

function openWipeModal(deviceNameValue) {
  $('#wipe-device-name').value = '';
  $('#wipe-admin-password').value = '';
  $('#wipe-confirm-modal').dataset.deviceId = currentDeviceId;
  $('#wipe-confirm-modal').dataset.deviceName = deviceNameValue;
  $('#wipe-confirm-modal').classList.remove('hidden');
}

function closeWipeModal() {
  $('#wipe-confirm-modal').classList.add('hidden');
}

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}${path}`, { ...opts, headers });
  if (res.status === 401) {
    logout();
    throw new Error('Session expired');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || data.message || `HTTP ${res.status}`);
  }
  return data;
}

function setConnection(online, label) {
  const dot = $('#ws-dot');
  const text = $('#ws-label');
  if (dot) dot.className = `dot ${online ? 'online' : 'offline'}`;
  if (text) text.textContent = label;
}

function wsConnectAdmin() {
  if (!token) return;
  clearTimeout(wsReconnectTimer);
  try {
    wsAdmin = new WebSocket(`${WS_BASE}/ws/admin?token=${encodeURIComponent(token)}`);
  } catch {
    wsReconnect(3000);
    return;
  }
  wsAdmin.onopen = () => {
    wsReady = true;
    setConnection(true, 'Connected');
    if (currentDeviceId && currentTab === 'mirror') {
      sendAdmin({ t: 'subscribe_screen', deviceId: currentDeviceId });
    }
  };
  wsAdmin.onclose = () => {
    wsReady = false;
    setConnection(false, 'Reconnecting…');
    wsReconnect(3000);
  };
  wsAdmin.onerror = () => {
    setConnection(false, 'Connection error');
  };
  wsAdmin.onmessage = (e) => {
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    handleAdminMessage(msg);
  };
}

function wsReconnect(delay) {
  if (!token) return;
  clearTimeout(wsReconnectTimer);
  wsReconnectTimer = setTimeout(wsConnectAdmin, delay);
}

function handleAdminMessage(msg) {
  switch (msg.t || msg.type) {
    case 'devices_snapshot': {
      devices = (msg.devices || []).map(normalizeDevice);
      renderFleet();
      if (currentDeviceId && !devices.some((d) => d.id === currentDeviceId)) {
        clearDeviceSelection();
      }
      if (!currentDeviceId && devices.length) {
        const first = devices.find((d) => d.isOnline) || devices[0];
        selectDevice(first.id);
      } else if (currentDeviceId) {
        const d = getCurrentDevice();
        if (d) {
          updateStatusBar(d);
          updateOverview(d);
        }
      }
      if (isTopAdmin) loadTopOverview();
      break;
    }
    case 'device_state': {
      if (!msg.device) break;
      const device = upsertDevice({ ...msg.device, isOnline: msg.online ?? msg.device.isOnline });
      renderFleet();
      if (device.id === currentDeviceId) {
        updateStatusBar(device);
        updateOverview(device);
      }
      if (isTopAdmin) loadTopOverview();
      break;
    }
    case 'device_paired': {
      if (!msg.device) break;
      upsertDevice(msg.device);
      renderFleet();
      break;
    }
    case 'device_status': {
      const d = devices.find((x) => x.id === msg.deviceId);
      if (d) {
        if (msg.battery) d.battery = { ...msg.battery };
        if (msg.grants) d.grants = { ...msg.grants };
        if (msg.network) d.network = { ...msg.network };
        if (msg.ip) d.ip = msg.ip;
        if (d.id === currentDeviceId) {
          updateStatusBar(d);
          updateBattery(d);
          updateGrants(d);
        }
      }
      break;
    }
    case 'device_location': {
      if (msg.deviceId === currentDeviceId && msg.location) {
        addLocation(msg.location);
      }
      break;
    }
    case 'log': {
      if (msg.entry && messageInScope(msg.entry)) {
        appendLiveLog(msg.entry);
      }
      break;
    }
    case 'res': {
      handleCommandResult(msg);
      break;
    }
    case 'screen_frame': {
      if (msg.deviceId && msg.deviceId !== currentDeviceId) break;
      renderScreenFrame(msg);
      break;
    }
    case 'screen_state': {
      if (msg.deviceId && msg.deviceId !== currentDeviceId) break;
      screenStreaming = Boolean(msg.streaming);
      updateScreenStatus(screenStreaming ? 'screen streaming active' : 'screen sharing off');
      break;
    }
    case 'screen_audio_state': {
      if (msg.deviceId && msg.deviceId !== currentDeviceId) break;
      if (msg.enabled) {
        $('#screen-status').textContent = `screen streaming active · audio ${msg.sampleRate || 48000} Hz`;
      }
      break;
    }
    case 'screen_frame_get': {
      const resolver = pendingFrames.get(msg.id);
      if (resolver) {
        pendingFrames.delete(msg.id);
        resolver(msg);
      }
      break;
    }
    case 'pairing_qr': {
      openQrModal(msg.qr, msg.code || msg.token || msg.pairingToken || '');
      break;
    }
  }
}

function messageInScope(entry) {
  if (!currentDeviceId) return !entry.deviceId;
  if (!entry.deviceId) return true;
  return entry.deviceId === currentDeviceId;
}

function sendAdmin(msg) {
  if (wsAdmin && wsAdmin.readyState === WebSocket.OPEN) {
    const payload = { ...msg };
    if (payload.type && !payload.t) {
      payload.t = payload.type;
      delete payload.type;
    }
    wsAdmin.send(JSON.stringify(payload));
    return true;
  }
  return false;
}

function sendCmd(cmd, args = {}, opts = {}) {
  return new Promise((resolve, reject) => {
    if (!currentDeviceId) {
      reject(new Error('No device selected'));
      return;
    }
    if (!wsReady || !wsAdmin || wsAdmin.readyState !== WebSocket.OPEN) {
      reject(new Error('Not connected to server'));
      return;
    }
    const id = cmdSeq++;
    const timeoutMs = opts.timeoutMs || 30000;
    const timer = setTimeout(() => {
      pendingCommands.delete(id);
      reject(new Error(`${cmd} timed out`));
    }, timeoutMs);
    pendingCommands.set(id, { resolve, reject, timer, cmd });
    sendAdmin({
      t: 'cmd',
      id,
      deviceId: currentDeviceId,
      cmd,
      args,
      ...(opts.confirmPassword ? { confirmPassword: opts.confirmPassword } : {}),
    });
  });
}

async function run(cmd, args = {}, opts = {}) {
  try {
    const data = await sendCmd(cmd, args, opts);
    if (!opts.silent) toast(opts.successMessage || `${cmd}: ok`, 'ok');
    return data;
  } catch (e) {
    toast(opts.errorPrefix || `${cmd} failed: ${e.message}`, 'error');
    return null;
  }
}

function handleCommandResult(msg) {
  const entry = pendingCommands.get(msg.id);
  if (entry) {
    pendingCommands.delete(msg.id);
    clearTimeout(entry.timer);
    if (msg.ok) entry.resolve(msg.data || {});
    else entry.reject(new Error(msg.err || 'command failed'));
    return;
  }
  if (!msg.ok) {
    toast(`${msg.cmd || 'command'} failed: ${msg.err || 'unknown error'}`, 'error');
  }
}

function renderFleet() {
  const online = devices.filter((d) => d.isOnline).length;
  $('#fleet-counts').textContent = `${online} / ${devices.length} online`;
  $('#device-count').textContent = String(devices.length);
  renderDeviceList();
  renderDeviceSelector();
}

function renderDeviceList() {
  const list = $('#device-list');
  if (!devices.length) {
    list.innerHTML = '<div class="small dim empty-sidebar">No devices linked yet</div>';
    return;
  }
  list.innerHTML = devices.map((d) => {
    const battery = d.battery && typeof d.battery.level === 'number' ? `${d.battery.level}%` : '';
    const owner = isTopAdmin && d.adminEmail ? `<span class="owner">${escapeHtml(d.adminEmail)}</span>` : '';
    return `
      <div class="device-item${currentDeviceId === d.id ? ' active' : ''}" data-id="${escapeHtml(d.id)}">
        <div class="device-row">
          <span class="dot ${d.isOnline ? 'online' : 'offline'}"></span>
          <span class="device-name">${escapeHtml(deviceName(d))}</span>
          ${battery ? `<span class="device-battery">${battery}</span>` : ''}
        </div>
        <div class="device-meta">
          <span>${escapeHtml(d.model || 'Unknown model')}</span>
          <span class="${d.isOnline ? 'online' : 'offline'}">${d.isOnline ? 'Online' : 'Offline'}</span>
        </div>
        <div class="device-meta small">
          <span>${d.lastSeenAt ? timeAgo(d.lastSeenAt) : 'Never seen'}</span>
          ${owner}
        </div>
      </div>
    `;
  }).join('');
  $$('.device-item', list).forEach((el) => {
    el.onclick = () => selectDevice(el.dataset.id);
  });
}

function renderDeviceSelector() {
  const sel = $('#device-selector');
  const value = currentDeviceId || '';
  sel.innerHTML = '<option value="">Select a device…</option>' +
    devices.map((d) => `<option value="${escapeHtml(d.id)}">${escapeHtml(deviceName(d))}${d.isOnline ? ' · online' : ' · offline'}</option>`).join('');
  sel.value = value;
  sel.disabled = devices.length === 0;
}

function clearDeviceSelection() {
  currentDeviceId = null;
  filesCurrentPath = FS_ROOT;
  filesData = null;
  locationsData = [];
  $('#device-tabs').classList.add('hidden');
  $('#no-device-selected').classList.remove('hidden');
  $('#device-selector').value = '';
  $('#screen-img').classList.add('hidden');
  $('#screen-placeholder').classList.remove('hidden');
  $('#screen-status').textContent = 'screen sharing off — click Start Mirror and approve on phone';
}

function selectDevice(id) {
  if (!id) {
    clearDeviceSelection();
    return;
  }
  const changed = currentDeviceId !== id;
  currentDeviceId = id;
  if (changed) {
    sendAdmin({ t: 'subscribe_screen', deviceId: null });
    filesCurrentPath = FS_ROOT;
    filesData = null;
    locationsData = [];
    screenStreaming = false;
    $('#screen-img').classList.add('hidden');
    $('#screen-img').removeAttribute('src');
    $('#screen-placeholder').classList.remove('hidden');
    $('#screen-status').textContent = 'screen sharing off — click Start Mirror and approve on phone';
    $('#files-body').innerHTML = '';
    $('#files-breadcrumbs').innerHTML = '';
    $('#files-status').textContent = '';
    $('#locations-list').innerHTML = '';
    $('#location-map').classList.add('hidden');
    $('#live-location-placeholder').classList.remove('hidden');
    $('#logs-content').innerHTML = '';
  }
  $$('.device-item').forEach((el) => el.classList.toggle('active', el.dataset.id === id));
  $('#device-selector').value = id;
  $('#device-tabs').classList.remove('hidden');
  $('#no-device-selected').classList.add('hidden');
  const d = getCurrentDevice();
  if (d) {
    updateStatusBar(d);
    updateOverview(d);
  }
  if (currentTab === 'files') refreshFiles(filesCurrentPath);
  else if (currentTab === 'location') loadLocations();
  else if (currentTab === 'logs') loadLogs();
  else if (currentTab === 'mirror') {
    sendAdmin({ t: 'subscribe_screen', deviceId: id });
  }
}

function updateStatusBar(d) {
  $('#dsb-dot').className = `dot ${d.isOnline ? 'online' : 'offline'}`;
  $('#dsb-name').textContent = deviceName(d);
  $('#dsb-model').textContent = [d.brand, d.model, d.osVersion ? `Android ${d.osVersion}` : null]
    .filter(Boolean).join(' · ');
  const battery = d.battery;
  $('#dsb-battery').textContent = battery && typeof battery.level === 'number'
    ? `${battery.level}%${battery.charging ? ' ⚡' : ''}` : 'battery --';
  const net = d.network;
  $('#dsb-network').textContent = net && (net.type || net.online != null)
    ? `net ${net.type || (net.online ? 'online' : 'offline')}` : 'net --';
  $('#dsb-ip').textContent = d.ip ? `ip ${d.ip}` : 'ip --';
  $('#dsb-seen').textContent = d.lastSeenAt ? `seen ${timeAgo(d.lastSeenAt)}` : 'never seen';
}

function updateOverview(d) {
  const info = [];
  info.push(`<div><strong>Name:</strong> ${escapeHtml(deviceName(d))}</div>`);
  info.push(`<div><strong>Model:</strong> ${escapeHtml([d.brand, d.model].filter(Boolean).join(' ') || '--')}</div>`);
  info.push(`<div><strong>Android:</strong> ${escapeHtml(d.osVersion || '--')} <span class="dim">(SDK ${d.sdk ?? '--'})</span></div>`);
  info.push(`<div><strong>Status:</strong> <span class="${d.isOnline ? 'online' : 'offline'}">${d.isOnline ? 'Online' : 'Offline'}</span></div>`);
  info.push(`<div><strong>IP:</strong> ${escapeHtml(d.ip || '--')}</div>`);
  info.push(`<div><strong>Last seen:</strong> ${d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString() : 'Never'}</div>`);
  info.push(`<div><strong>Paired:</strong> ${d.pairedAt ? new Date(d.pairedAt).toLocaleString() : '--'}</div>`);
  if (isTopAdmin && d.adminEmail) info.push(`<div><strong>Owner:</strong> ${escapeHtml(d.adminEmail)}</div>`);
  $('#overview-info').innerHTML = info.join('');
  updateBattery(d);
  updateGrants(d);
}

function updateBattery(d) {
  const level = d.battery && typeof d.battery.level === 'number' ? d.battery.level : null;
  const fill = $('#overview-battery-fill');
  if (level == null) {
    fill.style.width = '0%';
    fill.className = 'battery-fill';
    $('#overview-battery-info').textContent = '--';
    return;
  }
  fill.style.width = `${level}%`;
  fill.className = `battery-fill ${level <= 20 ? 'low' : level <= 50 ? 'mid' : 'high'}`;
  const extras = [];
  if (d.battery.charging) extras.push('charging');
  if (d.battery.lowPower) extras.push('power saving');
  $('#overview-battery-info').textContent = `${level}%${extras.length ? ` · ${extras.join(', ')}` : ''}`;
}

const GRANT_LABELS = {
  admin: 'Device Admin',
  deviceOwner: 'Device Owner',
  storage: 'File Access',
  accessibility: 'Accessibility',
  location: 'Location',
  dpcProvisioned: 'DPC Provisioned',
  accessibilityPermitted: 'Accessibility Policy',
  notifications: 'Notifications',
};

function updateGrants(d) {
  const grants = d.grants || {};
  const keys = Object.keys(GRANT_LABELS).filter((k) => k in grants);
  const extra = Object.keys(grants).filter((k) => !(k in GRANT_LABELS));
  if (!keys.length && !extra.length) {
    $('#overview-grants').innerHTML = '<span class="dim">No grant information reported yet.</span>';
    return;
  }
  const items = [...keys, ...extra].map((k) => {
    const ok = Boolean(grants[k]);
    const label = GRANT_LABELS[k] || k;
    return `<span class="grant-badge ${ok ? 'grant-ok' : 'grant-no'}">${ok ? '✓' : '✕'} ${escapeHtml(label)}</span>`;
  });
  $('#overview-grants').innerHTML = items.join('');
}

async function refreshBattery() {
  const data = await run('battery', {}, { silent: true });
  if (!data) return;
  const d = getCurrentDevice();
  if (!d) return;
  d.battery = data;
  updateBattery(d);
  updateStatusBar(d);
  toast('Battery refreshed', 'ok');
}

async function refreshGrants() {
  const data = await run('admin_status', {}, { silent: true });
  if (!data) return;
  const d = getCurrentDevice();
  if (!d) return;
  d.grants = data;
  updateGrants(d);
  toast('Status refreshed', 'ok');
}

function joinPath(base, name) {
  const cleanBase = base && base !== '/' ? base.replace(/\/+$/, '') : '';
  const cleanName = String(name || '').replace(/^\/+/, '');
  return `${cleanBase}/${cleanName}` || '/';
}

function parentPath(path) {
  const parts = String(path || '').split('/').filter(Boolean);
  parts.pop();
  return `/${parts.join('/')}`;
}

async function refreshFiles(path = filesCurrentPath) {
  if (!currentDeviceId) return;
  filesCurrentPath = path;
  $('#files-status').textContent = 'Loading…';
  try {
    const data = await sendCmd('fs_list', { path: filesCurrentPath });
    filesData = data;
    filesCurrentPath = data.path || filesCurrentPath;
    renderFiles(data);
  } catch (e) {
    $('#files-status').textContent = `Failed to list directory: ${e.message}`;
    toast(`Files: ${e.message}`, 'error');
  }
}

function renderFiles(msg) {
  const path = msg.path || filesCurrentPath;
  filesCurrentPath = path;
  const crumbs = buildBreadcrumbs(path);
  $('#files-breadcrumbs').innerHTML = crumbs;
  $$('.crumb', $('#files-breadcrumbs')).forEach((el) => {
    el.onclick = () => refreshFiles(el.dataset.path);
  });

  const isRoot = !path || path === FS_ROOT;
  $('#files-up').disabled = isRoot;
  $('#files-up').onclick = () => {
    if (!isRoot) refreshFiles(parentPath(path));
  };

  const dirs = msg.dirs || [];
  const files = msg.files || [];
  const body = $('#files-body');
  const rows = [];
  dirs.forEach((e) => {
    rows.push(`
      <tr data-path="${escapeHtml(e.path)}" data-name="${escapeHtml(e.name)}" data-type="dir">
        <td><button class="link-btn file-name" data-action="open"><span class="icon-dir">📁</span>${escapeHtml(e.name)}</button></td>
        <td class="dim">--</td>
        <td>${e.modified ? new Date(e.modified).toLocaleString() : ''}</td>
        <td class="actions-col">
          <button class="ghost icon-btn" data-action="open" title="Open">Open</button>
          <button class="ghost icon-btn" data-action="rename" title="Rename">Rename</button>
          <button class="ghost icon-btn danger-text" data-action="delete" title="Delete">Delete</button>
        </td>
      </tr>
    `);
  });
  files.forEach((e) => {
    rows.push(`
      <tr data-path="${escapeHtml(e.path)}" data-name="${escapeHtml(e.name)}" data-type="file">
        <td><button class="link-btn file-name" data-action="preview"><span class="icon-file">📄</span>${escapeHtml(e.name)}</button></td>
        <td class="dim">${formatBytes(e.size)}</td>
        <td>${e.modified ? new Date(e.modified).toLocaleString() : ''}</td>
        <td class="actions-col">
          <button class="ghost icon-btn" data-action="preview" title="Preview">View</button>
          <button class="ghost icon-btn" data-action="download" title="Download">Download</button>
          <button class="ghost icon-btn" data-action="rename" title="Rename">Rename</button>
          <button class="ghost icon-btn danger-text" data-action="delete" title="Delete">Delete</button>
        </td>
      </tr>
    `);
  });
  body.innerHTML = rows.join('');
  $('#files-empty').classList.toggle('hidden', rows.length > 0);
  $('#files-status').textContent = `${path} · ${dirs.length} folders, ${files.length} files`;
}

function buildBreadcrumbs(path) {
  let html = `<span class="crumb" data-path="${FS_ROOT}">Internal storage</span>`;
  if (!path || path === FS_ROOT) return html;
  let rel = path;
  if (path.startsWith(`${FS_ROOT}/`)) rel = path.slice(FS_ROOT.length + 1);
  else rel = path.replace(/^\/+/, '');
  let acc = FS_ROOT;
  rel.split('/').filter(Boolean).forEach((part) => {
    acc += `/${part}`;
    html += `<span class="crumb-sep">/</span><span class="crumb" data-path="${escapeHtml(acc)}">${escapeHtml(part)}</span>`;
  });
  return html;
}

async function makeFolder() {
  const name = prompt('New folder name:');
  if (!name) return;
  const data = await run('fs_mkdir', { path: joinPath(filesCurrentPath, name) });
  if (data) refreshFiles();
}

async function renameEntry(path, currentName) {
  const next = prompt('Rename to:', currentName);
  if (!next || next === currentName) return;
  if (next.includes('/')) {
    toast('Name cannot contain "/"', 'error');
    return;
  }
  const data = await run('fs_rename', { path, newName: next });
  if (data) refreshFiles();
}

async function deleteEntry(path, name) {
  if (!confirm(`Delete ${name} on the phone? This cannot be undone.`)) return;
  const data = await run('fs_delete', { path });
  if (data !== null) refreshFiles();
}

async function previewEntry(path, name) {
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  const imageExts = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']);
  try {
    if (imageExts.has(ext)) {
      const data = await sendCmd('fs_chunk', { path, start: 0, length: 3 * 1024 * 1024 });
      const mime = ext === 'jpg' ? 'jpeg' : ext;
      openModal(name, `<img src="data:image/${mime};base64,${data.b64}" alt="${escapeHtml(name)}" />`);
    } else {
      const data = await sendCmd('fs_read', { path, maxBytes: 128 * 1024 });
      const text = data.truncated ? `${data.text}\n\n[truncated]` : data.text;
      openModal(name, `<pre>${escapeHtml(text)}</pre>`);
    }
  } catch (e) {
    toast(`Preview failed: ${e.message}`, 'error');
  }
}

async function downloadEntry(path, name) {
  const chunkSize = 512 * 1024;
  const parts = [];
  let offset = 0;
  let total = null;
  try {
    for (let guard = 0; guard < 10000; guard++) {
      const data = await sendCmd('fs_chunk', { path, start: offset, length: chunkSize }, { timeoutMs: 60000 });
      total = data.total;
      if (!data.size || !data.b64) break;
      parts.push(b64ToBytes(data.b64));
      offset += data.size;
      $('#files-status').textContent = `Downloading ${name}… ${formatBytes(offset)}${total ? ` / ${formatBytes(total)}` : ''}`;
      if (offset >= total) break;
    }
    const blob = new Blob(parts, { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    $('#files-status').textContent = `Downloaded ${name} (${formatBytes(blob.size)})`;
    toast(`Downloaded ${name}`, 'ok');
  } catch (e) {
    toast(`Download failed: ${e.message}`, 'error');
    $('#files-status').textContent = `Download failed: ${e.message}`;
  }
}

async function uploadFiles(fileList) {
  if (!currentDeviceId) return;
  if (uploading) {
    toast('Upload already in progress', 'warn');
    return;
  }
  const files = [...fileList];
  if (!files.length) return;
  uploading = true;
  const chunkSize = 256 * 1024;
  try {
    for (const file of files) {
      const buffer = new Uint8Array(await file.arrayBuffer());
      const chunks = Math.max(1, Math.ceil(buffer.length / chunkSize));
      const target = joinPath(filesCurrentPath, file.name);
      for (let i = 0; i < chunks; i++) {
        const slice = buffer.subarray(i * chunkSize, Math.min(buffer.length, (i + 1) * chunkSize));
        $('#files-status').textContent = `Uploading ${file.name}… ${i + 1}/${chunks} (${formatBytes(buffer.length)})`;
        await sendCmd('fs_write', {
          path: target,
          b64: bytesToB64(slice),
          append: i > 0,
        }, { timeoutMs: 60000 });
      }
    }
    toast(`Uploaded ${files.length} file(s)`, 'ok');
    refreshFiles();
  } catch (e) {
    toast(`Upload failed: ${e.message}`, 'error');
    $('#files-status').textContent = `Upload failed: ${e.message}`;
  } finally {
    uploading = false;
  }
}

async function loadLocations() {
  if (!currentDeviceId) return;
  try {
    const res = await api(`/api/devices/${encodeURIComponent(currentDeviceId)}/locations?limit=20`);
    locationsData = res.locations || [];
    renderLocations();
  } catch (e) {
    toast(`Locations failed: ${e.message}`, 'error');
  }
}

function renderLocations() {
  const list = $('#locations-list');
  if (!locationsData.length) {
    list.innerHTML = '<div class="small dim">No location history yet.</div>';
    $('#location-count').textContent = '0 locations';
    return;
  }
  list.innerHTML = locationsData.map((l, idx) => `
    <div class="location-item" data-index="${idx}">
      <div class="loc-main">
        <strong>${escapeHtml(l.source || 'live')}</strong>
        <span class="small dim">${l.recordedAt ? new Date(l.recordedAt).toLocaleString() : ''}</span>
      </div>
      <div class="loc-coords small">${Number(l.latitude).toFixed(6)}, ${Number(l.longitude).toFixed(6)}${l.accuracy ? ` ±${Math.round(l.accuracy)}m` : ''}</div>
      <div class="row">
        <button class="ghost icon-btn" data-loc-map="${idx}">Show on map</button>
        ${l.maps && l.maps.open ? `<a class="ghost icon-btn link-out" href="${escapeHtml(l.maps.open)}" target="_blank" rel="noopener">OpenStreetMap</a>` : ''}
      </div>
    </div>
  `).join('');
  $('#location-count').textContent = `${locationsData.length} locations`;
  $$('.location-item', list).forEach((el) => {
    el.onclick = (e) => {
      if (e.target.closest('a')) return;
      const idx = Number(el.dataset.index);
      showLocationOnMap(locationsData[idx]);
    };
  });
  if (locationsData.length) showLocationOnMap(locationsData[0]);
}

function showLocationOnMap(loc) {
  if (!loc) return;
  const embed = loc.maps && loc.maps.embed;
  if (!embed) {
    $('#location-map').classList.add('hidden');
    $('#live-location-placeholder').classList.remove('hidden');
    $('#live-location-placeholder').textContent = 'This location has no map data.';
    return;
  }
  $('#location-map').src = embed;
  $('#location-map').classList.remove('hidden');
  $('#live-location-placeholder').classList.add('hidden');
}

function addLocation(loc) {
  const normalized = {
    ...loc,
    recordedAt: loc.recordedAt || loc.timestamp || Date.now(),
    maps: loc.maps || (typeof loc.latitude === 'number' && typeof loc.longitude === 'number' ? {
      open: `https://www.openstreetmap.org/?mlat=${loc.latitude}&mlon=${loc.longitude}#map=17/${loc.latitude}/${loc.longitude}`,
      embed: `https://www.openstreetmap.org/export/embed.html?bbox=${(loc.longitude - 0.004).toFixed(5)}%2C${(loc.latitude - 0.004).toFixed(5)}%2C${(loc.longitude + 0.004).toFixed(5)}%2C${(loc.latitude + 0.004).toFixed(5)}&layer=mapnik&marker=${loc.latitude}%2C${loc.longitude}`,
    } : null),
  };
  locationsData = [normalized, ...locationsData].slice(0, 20);
  renderLocations();
}

async function trackCurrentLocation() {
  const data = await run('locate', { mode: 'current' }, { silent: true });
  if (!data) return;
  if (typeof data.latitude === 'number' && typeof data.longitude === 'number') {
    addLocation({ ...data, source: data.source || 'live', recordedAt: data.capturedAt || Date.now() });
    toast('Location updated', 'ok');
  } else {
    toast('No location fix returned', 'warn');
  }
  loadLocations();
}

async function enableDeviceLocation() {
  const data = await run('locate_on', { lock: true }, { silent: true });
  if (!data) return;
  if (data.result === 'applied' || data.enabled === true) {
    toast(`Location turned on (${data.method || 'device policy'})`, 'ok');
  } else {
    toast(`Could not turn on location: ${data.reason || data.error || 'unknown error'}`, 'warn');
  }
  const loc = data.location;
  if (loc && typeof loc.latitude === 'number' && typeof loc.longitude === 'number') {
    addLocation({ ...loc, source: loc.source || 'live', recordedAt: loc.capturedAt || Date.now() });
  }
  loadLocations();
}

async function loadLogs() {
  if (!currentDeviceId) return;
  try {
    const res = await api(`/api/devices/${encodeURIComponent(currentDeviceId)}/logs?limit=100`);
    logItems = (res.logs || []).map((l) => ({
      kind: 'command',
      at: l.createdAt,
      cmd: l.cmd,
      ok: l.ok,
      actor: l.actorEmail,
      detail: l.ok === false ? (l.error || 'failed') : (l.resultSummary || 'ok'),
      args: l.args,
    }));
    renderLogs();
  } catch (e) {
    toast(`Logs failed: ${e.message}`, 'error');
  }
}

function appendLiveLog(entry) {
  logItems.unshift({
    kind: 'event',
    at: entry.at || Date.now(),
    cmd: entry.type || 'log',
    ok: !/fail|error/i.test(entry.text || ''),
    detail: entry.text || '',
    actor: null,
  });
  if (logItems.length > 300) logItems.length = 300;
  renderLogs();
}

function renderLogs() {
  const container = $('#logs-content');
  if (!container) return;
  const filter = ($('#logs-filter').value || '').trim().toLowerCase();
  const items = filter
    ? logItems.filter((item) => [item.cmd, item.actor, item.detail].filter(Boolean).join(' ').toLowerCase().includes(filter))
    : logItems;
  if (!items.length) {
    container.innerHTML = `<div class="log-entry dim">${filter ? 'No log entries match the filter.' : 'No command history yet.'}</div>`;
    return;
  }
  container.innerHTML = items.map((item) => {
    const status = item.ok === false ? 'error' : 'info';
    const time = item.at ? new Date(item.at).toLocaleString() : '';
    const actor = item.actor ? ` · ${escapeHtml(item.actor)}` : '';
    const args = item.args && Object.keys(item.args).length ? ` · ${escapeHtml(JSON.stringify(item.args))}` : '';
    return `<div class="log-entry ${status}">
      <span class="log-time">${time}</span>
      <span class="log-cmd">${escapeHtml(item.cmd || 'event')}</span>
      <span class="log-detail">${escapeHtml(item.detail || '')}${args}${actor}</span>
    </div>`;
  }).join('');
}

function setScreenStatus(text) {
  $('#screen-status').textContent = text;
}

function updateScreenStatus(text) {
  setScreenStatus(text);
}

function renderScreenFrame(msg) {
  if (!msg || !msg.b64) return;
  const img = $('#screen-img');
  img.src = `data:image/jpeg;base64,${msg.b64}`;
  img.classList.remove('hidden');
  $('#screen-placeholder').classList.add('hidden');
  const size = msg.width && msg.height ? ` · ${msg.width}×${msg.height}` : '';
  updateScreenStatus(`streaming${size}`);
}

function requestScreenFrame() {
  return new Promise((resolve) => {
    if (!wsReady) {
      resolve({ ok: false, err: 'not connected' });
      return;
    }
    const id = frameSeq++;
    const timer = setTimeout(() => {
      pendingFrames.delete(id);
      resolve({ ok: false, err: 'screenshot timed out' });
    }, 12000);
    pendingFrames.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    sendAdmin({ t: 'screen_frame_get', id, deviceId: currentDeviceId, requestId: id });
  });
}

async function startMirror() {
  const args = {
    width: +$('#screen-resolution').value,
    fps: +$('#screen-fps').value,
    quality: +$('#screen-quality').value,
    audio: $('#screen-audio').checked,
  };
  screenConfig = { ...args };
  const data = await run('screen_start', args, { silent: true });
  if (!data) return;
  sendAdmin({ t: 'subscribe_screen', deviceId: currentDeviceId });
  setScreenStatus('screen_start sent — approve the capture prompt on the phone');
  toast('Screen start requested', 'ok');
}

async function stopMirror() {
  await run('screen_stop', {}, { silent: true });
  sendAdmin({ t: 'subscribe_screen', deviceId: null });
  screenStreaming = false;
  $('#screen-img').classList.add('hidden');
  $('#screen-img').removeAttribute('src');
  $('#screen-placeholder').classList.remove('hidden');
  setScreenStatus('screen sharing off');
  toast('Screen stopped', 'ok');
}

async function applyScreenOptions() {
  const args = {
    width: +$('#screen-resolution').value,
    fps: +$('#screen-fps').value,
    quality: +$('#screen-quality').value,
  };
  screenConfig = { ...screenConfig, ...args };
  if (!screenStreaming) {
    toast('Options saved — they apply on next Start Mirror', 'info');
    return;
  }
  const data = await run('screen_options', args);
  if (data) toast(`Options applied: ${data.width}p @ ${data.fps}fps`, 'ok');
}

async function takeScreenshot() {
  const res = await requestScreenFrame();
  if (res.ok && res.frame && res.frame.b64) {
    renderScreenFrame(res.frame);
    toast('Screenshot captured', 'ok');
  } else {
    toast(`Screenshot failed: ${res.err || 'no frame'}`, 'error');
  }
}

function normalizedPoint(img, clientX, clientY) {
  const rect = img.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
  };
}

function setupMirrorGestures() {
  const img = $('#screen-img');
  let dragStart = null;
  let dragging = false;

  img.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    img.setPointerCapture?.(e.pointerId);
    dragStart = normalizedPoint(img, e.clientX, e.clientY);
    dragging = false;
  });
  img.addEventListener('pointermove', (e) => {
    if (!dragStart) return;
    const p = normalizedPoint(img, e.clientX, e.clientY);
    if (Math.abs(p.x - dragStart.x) > 0.02 || Math.abs(p.y - dragStart.y) > 0.02) dragging = true;
  });
  img.addEventListener('pointerup', (e) => {
    if (!dragStart) return;
    const p = normalizedPoint(img, e.clientX, e.clientY);
    if (dragging) {
      sendCmd('swipe', {
        x1: dragStart.x, y1: dragStart.y, x2: p.x, y2: p.y, normalized: true, durationMs: 250,
      }).catch(() => {});
    } else {
      sendCmd('tap', { x: p.x, y: p.y, normalized: true }).catch(() => {});
    }
    dragStart = null;
    dragging = false;
  });
  img.addEventListener('pointercancel', () => {
    dragStart = null;
    dragging = false;
  });
  img.addEventListener('wheel', (e) => {
    e.preventDefault();
    const p = normalizedPoint(img, e.clientX, e.clientY);
    sendCmd('scroll', {
      x: p.x, y: p.y, normalized: true, direction: e.deltaY > 0 ? -1 : 1,
    }).catch(() => {});
  }, { passive: false });
}

async function loadTopOverview() {
  if (!isTopAdmin) return;
  try {
    const res = await api('/api/top-admin/overview');
    const audit = res.recentAudit || [];
    $('#top-overview').innerHTML = `
      <div class="stat-grid">
        <div class="stat"><span class="stat-value">${res.totalDevices ?? 0}</span><span class="stat-label">Devices</span></div>
        <div class="stat"><span class="stat-value online">${res.onlineDevices ?? 0}</span><span class="stat-label">Online</span></div>
        <div class="stat"><span class="stat-value">${res.totalAdmins ?? 0}</span><span class="stat-label">Admins</span></div>
        <div class="stat"><span class="stat-value">${formatUptime(res.uptime || 0)}</span><span class="stat-label">Uptime</span></div>
        <div class="stat"><span class="stat-value">${formatBytes(res.dbSize || 0)}</span><span class="stat-label">Database</span></div>
      </div>
      <h4>Recent activity</h4>
      ${audit.length ? audit.slice(0, 8).map((e) => `<div class="small dim">${new Date(e.createdAt).toLocaleString()} · ${escapeHtml(e.actorEmail || 'system')} · ${escapeHtml(e.cmd)}${e.deviceAlias || e.deviceModel ? ` → ${escapeHtml(e.deviceAlias || e.deviceModel)}` : ''}</div>`).join('') : '<div class="small dim">No recent activity.</div>'}
    `;
  } catch (e) {
    $('#top-overview').textContent = `Failed: ${e.message}`;
  }
}

async function loadTopAdmins() {
  if (!isTopAdmin) return;
  try {
    const res = await api('/api/top-admin/users');
    const admins = res.users || [];
    $('#top-admins-list').innerHTML = admins.length ? admins.map((a) => `
      <div class="admin-item">
        <div class="admin-row">
          <strong>${escapeHtml(a.email)}</strong>
          ${a.isTopAdmin ? '<span class="badge top">Top Admin</span>' : ''}
          ${a.isActive === false ? '<span class="badge off">Suspended</span>' : ''}
        </div>
        <div class="small dim">Created: ${a.createdAt ? new Date(a.createdAt).toLocaleString() : '--'} · Devices: ${a.deviceCount ?? 0}</div>
        ${!a.isTopAdmin ? `<button class="ghost btn-toggle-admin" data-id="${escapeHtml(a.id)}" data-active="${a.isActive === false ? 'false' : 'true'}">${a.isActive === false ? 'Activate' : 'Suspend'}</button>` : ''}
      </div>
    `).join('') : '<div class="small dim">No administrator accounts.</div>';
    $$('.btn-toggle-admin').forEach((b) => {
      b.onclick = async () => {
        const nextActive = b.dataset.active !== 'true';
        try {
          await api(`/api/top-admin/users/${encodeURIComponent(b.dataset.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ isActive: nextActive }),
          });
          toast(nextActive ? 'Admin activated' : 'Admin suspended', 'ok');
          loadTopAdmins();
        } catch (e) {
          toast(`Update failed: ${e.message}`, 'error');
        }
      };
    });
  } catch (e) {
    $('#top-admins-list').textContent = `Failed: ${e.message}`;
  }
}

async function loadTopDevices() {
  if (!isTopAdmin) return;
  try {
    const res = await api('/api/top-admin/devices');
    const devs = res.devices || [];
    $('#top-devices-list').innerHTML = devs.length ? devs.map((d) => `
      <div class="device-item${d.isOnline ? '' : ' offline'}">
        <div class="device-row">
          <span class="dot ${d.isOnline ? 'online' : 'offline'}"></span>
          <span class="device-name">${escapeHtml(deviceName(d))}</span>
          <span class="small dim">${escapeHtml(d.adminEmail || '')}</span>
        </div>
        <div class="device-meta">${escapeHtml(d.model || 'Unknown')} · Android ${escapeHtml(d.osVersion || '--')} · <span class="${d.isOnline ? 'online' : 'offline'}">${d.isOnline ? 'Online' : 'Offline'}</span></div>
        <div class="device-meta small">Last seen: ${d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString() : 'Never'}</div>
        <div class="row">
          <button class="ghost icon-btn btn-select-top-device" data-id="${escapeHtml(d.id)}">Open</button>
          <button class="ghost icon-btn danger-text btn-unlink-device" data-id="${escapeHtml(d.id)}" data-name="${escapeHtml(deviceName(d))}">Unlink</button>
        </div>
      </div>
    `).join('') : '<div class="small dim">No devices on this server.</div>';
    $$('.btn-select-top-device').forEach((b) => {
      b.onclick = () => selectDevice(b.dataset.id);
    });
    $$('.btn-unlink-device').forEach((b) => {
      b.onclick = () => unlinkDevice(b.dataset.id, b.dataset.name);
    });
  } catch (e) {
    $('#top-devices-list').textContent = `Failed: ${e.message}`;
  }
}

async function loadTopAudit() {
  if (!isTopAdmin) return;
  try {
    const res = await api('/api/top-admin/audit?limit=200');
    const entries = res.audit || res.entries || [];
    $('#top-audit-list').innerHTML = entries.length ? entries.map((e) => `
      <div class="log-entry ${e.ok === false ? 'error' : ''}">
        <span class="log-time">${new Date(e.createdAt).toLocaleString()}</span>
        <span class="log-cmd">${escapeHtml(e.cmd)}</span>
        <span class="log-detail">${e.ok === false ? escapeHtml(e.error || 'failed') : escapeHtml(e.resultSummary || 'ok')} · ${escapeHtml(e.actorEmail || 'system')}${e.deviceAlias || e.deviceModel ? ` → ${escapeHtml(e.deviceAlias || e.deviceModel)}` : ''}</span>
      </div>
    `).join('') : '<div class="small dim">No audit entries.</div>';
  } catch (e) {
    $('#top-audit-list').textContent = `Failed: ${e.message}`;
  }
}

async function login(email, password) {
  const res = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  token = res.token;
  localStorage.setItem('phonelink_token', token);
  isTopAdmin = Boolean(res.isTopAdmin);
  $('#user-email').textContent = email;
  $('#btn-toggle-admin').classList.toggle('hidden', !isTopAdmin);
  $('#top-admin-panel').classList.add('hidden');
  showScreen('app-screen');
  await loadDevicesRest();
  wsConnectAdmin();
}

async function loadDevicesRest() {
  try {
    const res = await api('/api/devices');
    (res.devices || []).forEach((d) => upsertDevice(d));
    renderFleet();
    if (!currentDeviceId && devices.length) {
      const first = devices.find((d) => d.isOnline) || devices[0];
      selectDevice(first.id);
    }
  } catch {
    // WebSocket snapshot is the primary source; ignore REST errors here.
  }
}

function logout() {
  token = '';
  localStorage.removeItem('phonelink_token');
  isTopAdmin = false;
  wsReady = false;
  clearTimeout(wsReconnectTimer);
  if (wsAdmin) {
    try { wsAdmin.close(); } catch { /* ignore */ }
    wsAdmin = null;
  }
  pendingCommands.forEach((entry) => {
    clearTimeout(entry.timer);
    entry.reject(new Error('Signed out'));
  });
  pendingCommands.clear();
  devices = [];
  currentDeviceId = null;
  filesData = null;
  locationsData = [];
  logItems = [];
  setConnection(false, 'Signed out');
  $('#top-admin-panel').classList.add('hidden');
  $('#btn-toggle-admin').classList.add('hidden');
  showScreen('login-screen');
}

async function renameDevice() {
  const d = getCurrentDevice();
  if (!d) return;
  const next = prompt('Device display name:', d.alias || d.name || '');
  if (next === null) return;
  const alias = next.trim();
  if (!alias) {
    toast('Name cannot be empty', 'error');
    return;
  }
  try {
    const res = await api(`/api/devices/${encodeURIComponent(d.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ alias }),
    });
    upsertDevice(res.device);
    renderFleet();
    const updated = getCurrentDevice();
    if (updated) {
      updateStatusBar(updated);
      updateOverview(updated);
    }
    toast('Device renamed', 'ok');
  } catch (e) {
    toast(`Rename failed: ${e.message}`, 'error');
  }
}

async function unlinkDevice(id, name) {
  if (!id) return;
  if (!confirm(`Unlink ${name || 'this device'}? The phone will need to pair again.`)) return;
  try {
    await api(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
    devices = devices.filter((d) => d.id !== id);
    if (currentDeviceId === id) clearDeviceSelection();
    renderFleet();
    if (isTopAdmin) loadTopDevices();
    toast('Device unlinked', 'ok');
  } catch (e) {
    toast(`Unlink failed: ${e.message}`, 'error');
  }
}

// Helpers
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function formatBytes(b) {
  if (b == null) return '';
  const num = Number(b);
  if (!Number.isFinite(num)) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = num;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value.toFixed(i ? 1 : 0)} ${units[i]}`;
}
function formatUptime(ms) {
  const s = Math.floor((Number(ms) || 0) / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}
function timeAgo(ts) {
  const diff = Date.now() - Number(ts);
  if (!Number.isFinite(diff)) return 'unknown';
  const sec = Math.max(0, Math.floor(diff / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}d ago`;
  return new Date(Number(ts)).toLocaleDateString();
}
function bytesToB64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
function b64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// Event bindings
document.addEventListener('DOMContentLoaded', () => {
  if (token) {
    api('/api/auth/me').then(async (r) => {
      isTopAdmin = Boolean(r.isTopAdmin);
      $('#user-email').textContent = r.email || '';
      $('#btn-toggle-admin').classList.toggle('hidden', !isTopAdmin);
      $('#top-admin-panel').classList.add('hidden');
      showScreen('app-screen');
      await loadDevicesRest();
      wsConnectAdmin();
    }).catch(() => logout());
  } else {
    showScreen('login-screen');
  }

  $('#login-form').onsubmit = async (e) => {
    e.preventDefault();
    const email = $('#login-email').value.trim();
    const password = $('#login-password').value;
    $('#login-error').textContent = '';
    try {
      await login(email, password);
    } catch (err) {
      $('#login-error').textContent = err.message;
    }
  };

  $('#btn-logout').onclick = logout;
  $('#device-selector').onchange = (e) => selectDevice(e.target.value || null);
  $$('.tab').forEach((b) => { b.onclick = () => showTab(b.dataset.tab); });
  $$('.top-tab').forEach((b) => { b.onclick = () => showTopTab(b.dataset.topTab); });
  $('#top-admin-refresh').onclick = () => {
    const active = $('.top-tab.active');
    showTopTab(active ? active.dataset.topTab : 'overview');
  };
  $('#top-admin-close').onclick = () => $('#top-admin-panel').classList.add('hidden');
  $('#btn-toggle-admin').onclick = () => {
    const panel = $('#top-admin-panel');
    const opening = panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !opening);
    if (opening) showTopTab('overview');
  };

  $('#btn-add-device').onclick = async () => {
    try {
      const alias = prompt('Optional device alias (leave blank for phone model):', '');
      const res = await api('/api/pairing/admin-invite', {
        method: 'POST',
        body: JSON.stringify({ serverUrl: location.origin, alias: alias ? alias.trim() : undefined }),
      });
      openQrModal(res.qr, `Invite expires: ${new Date(res.expiresAt).toLocaleTimeString()}`);
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  /* DISABLED: Device Owner QR provisioning deferred to a future release.
  $('#btn-provision-device').onclick = async () => {
    try {
      const alias = prompt('Optional device alias (leave blank for phone model):', '');
      const res = await api('/api/provisioning/qr', {
        method: 'POST',
        body: JSON.stringify({ serverUrl: location.origin, alias: alias ? alias.trim() : undefined }),
      });
      const versionLine = res.versionName
        ? `Installs PhoneLink v${res.versionName}${res.versionCode ? ` (build ${res.versionCode})` : ''} · ${(res.apkSize / (1024 * 1024)).toFixed(0)} MB`
        : `Installs: ${res.apkFile || 'current APK'}`;
      const details = [
        versionLine,
        `Invite expires: ${new Date(res.expiresAt).toLocaleString()}`,
        res.warning ? `Note: ${res.warning}` : null,
      ]
        .filter(Boolean)
        .join('\n');
      openQrModal(res.qr, details, {
        title: 'Provision Device Owner',
        hint:
          'This only works on a factory-reset phone from the Android Setup Wizard: tap the welcome screen 6 times, connect to Wi-Fi, then scan this code. A normal scanner app cannot grant Device Owner.',
      });
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  */

  $('#btn-link-token-toggle').onclick = () => {
    const form = $('#link-token-form');
    const isHidden = form.classList.contains('hidden');
    form.classList.toggle('hidden', !isHidden);
    if (!isHidden) {
      $('#link-token-input').value = '';
      $('#link-token-alias').value = '';
      $('#link-token-error').textContent = '';
    } else {
      $('#link-token-input').focus();
    }
  };
  $('#btn-link-token-cancel').onclick = () => {
    $('#link-token-form').classList.add('hidden');
    $('#link-token-input').value = '';
    $('#link-token-alias').value = '';
    $('#link-token-error').textContent = '';
  };
  $('#btn-link-token-submit').onclick = async () => {
    const pairingToken = $('#link-token-input').value.trim();
    const alias = $('#link-token-alias').value.trim();
    $('#link-token-error').textContent = '';
    if (!pairingToken) {
      $('#link-token-error').textContent = 'Pairing token is required.';
      return;
    }
    $('#btn-link-token-submit').disabled = true;
    try {
      const res = await api('/api/pairing/claim', {
        method: 'POST',
        body: JSON.stringify({ pairingToken, alias: alias || undefined }),
      });
      toast(`Device linked: ${deviceName(res.device)}`, 'ok');
      $('#link-token-form').classList.add('hidden');
      $('#link-token-input').value = '';
      $('#link-token-alias').value = '';
      await loadDevicesRest();
    } catch (e) {
      $('#link-token-error').textContent = e.message;
    } finally {
      $('#btn-link-token-submit').disabled = false;
    }
  };
  $('#link-token-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#btn-link-token-submit').click();
  });

  $('#overview-refresh-battery').onclick = refreshBattery;
  $('#overview-refresh-grants').onclick = refreshGrants;
  $('#overview-lock').onclick = () => run('lock');
  $('#overview-wake').onclick = () => run('wake');
  $('#overview-ring').onclick = () => run('ring');
  $('#overview-ring-stop').onclick = () => run('ring_stop');
  $('#overview-toast').onclick = () => {
    const message = prompt('Toast message to show on the phone:');
    if (message) run('toast', { message });
  };
  $('#overview-open-url').onclick = () => {
    const url = prompt('URL to open on the phone:', 'https://');
    if (url) run('open_url', { url });
  };
  $('#device-rename').onclick = renameDevice;
  $('#device-unlink').onclick = () => {
    const d = getCurrentDevice();
    if (d) unlinkDevice(d.id, deviceName(d));
  };

  $('#files-refresh').onclick = () => refreshFiles(filesCurrentPath);
  $('#files-mkdir').onclick = makeFolder;
  $('#files-upload').onclick = () => $('#files-input').click();
  $('#files-input').onchange = (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    uploadFiles(files);
  };
  $('#files-body').addEventListener('click', (e) => {
    const button = e.target.closest('button[data-action]');
    if (!button) return;
    const row = button.closest('tr');
    if (!row) return;
    const action = button.dataset.action;
    const path = row.dataset.path;
    const name = row.dataset.name;
    if (action === 'open') refreshFiles(path);
    else if (action === 'preview') previewEntry(path, name);
    else if (action === 'download') downloadEntry(path, name);
    else if (action === 'rename') renameEntry(path, name);
    else if (action === 'delete') deleteEntry(path, name);
  });

  $('#locate-current').onclick = trackCurrentLocation;
  $('#locate-on').onclick = enableDeviceLocation;
  $('#locate-refresh').onclick = loadLocations;
  $('#locations-list').addEventListener('click', (e) => {
    const mapBtn = e.target.closest('button[data-loc-map]');
    if (!mapBtn) return;
    const idx = Number(mapBtn.dataset.locMap);
    showLocationOnMap(locationsData[idx]);
  });

  $('#screen-start').onclick = startMirror;
  $('#screen-stop').onclick = stopMirror;
  $('#screen-apply').onclick = applyScreenOptions;
  $('#screen-shot').onclick = takeScreenshot;
  $('#screen-full').onclick = () => {
    const wrap = $('#mirror-wrap');
    if (wrap.requestFullscreen) wrap.requestFullscreen();
  };
  ['screen-resolution', 'screen-fps', 'screen-quality'].forEach((id) => {
    $(`#${id}`).onchange = () => {
      screenConfig = {
        ...screenConfig,
        resolution: +$('#screen-resolution').value,
        fps: +$('#screen-fps').value,
        quality: +$('#screen-quality').value,
      };
    };
  });
  $('#screen-audio').onchange = (e) => {
    screenConfig.audio = e.target.checked;
  };
  $$('.screen-controls button[data-skey]').forEach((b) => {
    b.onclick = () => run('key', { key: b.dataset.skey }, { silent: true });
  });
  $('#screen-audio-mute').onchange = (e) => run('audio_mute', { mute: e.target.checked }, { silent: true });
  const volume = $('#screen-audio-volume');
  volume.onchange = (e) => {
    run('audio_volume', { volume: +e.target.value }, { silent: true });
  };
  $('#btn-vol-down').onclick = () => run('audio_volume_step', { step: -1 }, { silent: true });
  $('#btn-vol-up').onclick = () => run('audio_volume_step', { step: 1 }, { silent: true });
  $('#btn-screen-text').onclick = () => {
    const text = $('#screen-text').value;
    if (!text) return;
    run('text', { text }, { silent: true }).then((data) => {
      if (data?.ok) {
        $('#screen-text').value = '';
        toast('Text sent', 'ok');
      } else {
        toast('Text not accepted by any field', 'warn');
      }
    });
  };
  $('#screen-text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#btn-screen-text').click();
  });
  $('#btn-screen-keycode-enter').onclick = () => run('key_code', { code: 66 }, { silent: true });
  $('#btn-screen-keycode-del').onclick = () => run('key_code', { code: 67 }, { silent: true });

  setupMirrorGestures();

  $('#sec-apply-rules').onclick = () => run('password_rules', {
    minLength: +$('#sec-min-length').value,
    pinOnly: $('#sec-pin-only').checked,
  });
  $('#sec-set-pin').onclick = () => {
    const pin = $('#sec-new-pin').value;
    if (pin.length < 4) {
      toast('PIN must be at least 4 characters', 'error');
      return;
    }
    run('set_pin', { pin }).then((data) => {
      if (data) $('#sec-new-pin').value = '';
    });
  };
  $('#sec-lock-password').onclick = () => {
    if (!confirm('Lock the phone and block the client from changing its screen lock password? This requires Device Owner.')) return;
    run('lock_password_changes', {
      minLength: +$('#sec-min-length').value,
      pinOnly: $('#sec-pin-only').checked,
      password: $('#sec-new-pin').value,
    }).then((data) => {
      if (data && !data.warning) $('#sec-new-pin').value = '';
    });
  };
  $('#sec-unlock-password').onclick = () => {
    if (!confirm('Allow the client to change the screen lock password again?')) return;
    run('unlock_password_changes', {});
  };
  $('#sec-shutdown').onclick = () => {
    if (confirm('Shut down the phone?')) run('shutdown', {}, { timeoutMs: 60000 });
  };
  $('#sec-reboot').onclick = () => {
    if (confirm('Restart the phone?')) run('reboot', {}, { timeoutMs: 60000 });
  };
  $('#sec-wipe').onclick = () => {
    const d = getCurrentDevice();
    if (d) openWipeModal(deviceName(d));
  };
  $('#wipe-confirm-btn').onclick = () => {
    const modal = $('#wipe-confirm-modal');
    const deviceNameValue = $('#wipe-device-name').value.trim();
    const password = $('#wipe-admin-password').value;
    if (deviceNameValue !== modal.dataset.deviceName) {
      toast('Device name does not match', 'error');
      return;
    }
    if (!password) {
      toast('Admin password is required', 'error');
      return;
    }
    const targetId = modal.dataset.deviceId;
    closeWipeModal();
    if (targetId !== currentDeviceId) {
      toast('Selected device changed — reopen the wipe dialog', 'error');
      return;
    }
    sendCmd('wipe_data', { wipeExternal: false }, { confirmPassword: password, timeoutMs: 120000 })
      .then(() => toast('Wipe command accepted', 'ok'))
      .catch((e) => toast(`Wipe failed: ${e.message}`, 'error'));
  };
  $('#sec-send-toast').onclick = () => {
    const message = $('#sec-toast').value.trim();
    if (!message) return;
    run('toast', { message }).then((data) => {
      if (data) $('#sec-toast').value = '';
    });
  };

  $('#logs-refresh').onclick = loadLogs;
  $('#logs-filter').oninput = renderLogs;
  $('#logs-clear').onclick = () => {
    logItems = [];
    renderLogs();
  };

  $('#modal-close').onclick = closeModal;
  $('#modal').onclick = (e) => { if (e.target === $('#modal')) closeModal(); };
  $('#qr-modal-close').onclick = closeQrModal;
  $('#qr-modal').onclick = (e) => { if (e.target === $('#qr-modal')) closeQrModal(); };
  $('#wipe-modal-close').onclick = closeWipeModal;
  $('#wipe-cancel-btn').onclick = closeWipeModal;
  $('#wipe-confirm-modal').onclick = (e) => { if (e.target === $('#wipe-confirm-modal')) closeWipeModal(); };

  document.addEventListener('keydown', (e) => {
    if ($('#tab-mirror').classList.contains('hidden')) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    const map = { Escape: 'back', Home: 'home' };
    if (map[e.key]) {
      e.preventDefault();
      run('key', { key: map[e.key] }, { silent: true });
    }
  });
});
