// PhoneLink v2 Web Dashboard
const API_BASE = '';
const WS_BASE = (location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host;

let token = localStorage.getItem('phonelink_token') || '';
let wsAdmin = null;
let currentDeviceId = null;
let devices = [];
let isTopAdmin = false;
let currentTab = 'overview';
let screenConfig = { resolution: 720, fps: 8, quality: 70, audio: false };
let filesCurrentPath = '/';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function showScreen(id) {
  $$('.screen').forEach(el => el.classList.add('hidden'));
  $(`#${id}`).classList.remove('hidden');
}

function showTab(tab) {
  $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  $$('.tab-pane').forEach(p => p.classList.toggle('hidden', p.id !== `tab-${tab}`));
  currentTab = tab;
  if (tab === 'files') refreshFiles();
  if (tab === 'location') loadLocations();
  if (tab === 'logs') loadLogs();
  if (tab === 'mirror' && currentDeviceId) {
    sendAdmin({ t: 'subscribe_screen', deviceId: currentDeviceId });
  } else if (tab !== 'mirror') {
    // Unsubscribe from screen frames when leaving mirror tab
    sendAdmin({ t: 'subscribe_screen', deviceId: null });
  }
}

function showTopTab(tab) {
  $$('.top-tab').forEach(b => b.classList.toggle('active', b.dataset.topTab === tab));
  $$('.top-tab-pane').forEach(p => p.classList.toggle('hidden', p.id !== `top-tab-${tab}`));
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
}

function openQrModal(code, text) {
  $('#qr-img').src = `https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=${encodeURIComponent(code)}`;
  $('#qr-code-text').textContent = text;
  $('#qr-modal').classList.remove('hidden');
}

function closeQrModal() {
  $('#qr-modal').classList.add('hidden');
}

function openWipeModal(deviceName) {
  $('#wipe-device-name').value = '';
  $('#wipe-admin-password').value = '';
  $('#wipe-confirm-modal').dataset.deviceId = currentDeviceId;
  $('#wipe-confirm-modal').dataset.deviceName = deviceName;
  $('#wipe-confirm-modal').classList.remove('hidden');
}

function closeWipeModal() {
  $('#wipe-confirm-modal').classList.add('hidden');
}

function log(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `log-entry ${type}`;
  el.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  $('#logs-content').prepend(el);
}

function logTop(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `log-entry ${type}`;
  el.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  $('#top-audit-list').prepend(el);
}

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}${path}`, { ...opts, headers });
  if (res.status === 401) {
    logout();
    throw new Error('Session expired');
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: res.statusText }));
    throw new Error(err.message || `HTTP ${res.status}`);
  }
  return res.json();
}

async function wsConnectAdmin() {
  wsAdmin = new WebSocket(`${WS_BASE}/ws/admin?token=${encodeURIComponent(token)}`);
  wsAdmin.onopen = () => log('Admin WS connected');
  wsAdmin.onclose = () => {
    log('Admin WS disconnected', 'warn');
    setTimeout(wsConnectAdmin, 3000);
  };
  wsAdmin.onerror = e => log('Admin WS error', 'error');
  wsAdmin.onmessage = e => handleAdminMessage(JSON.parse(e.data));
}

function handleAdminMessage(msg) {
  log(`← ${msg.t || msg.type}`, 'debug');
  switch (msg.t || msg.type) {
    case 'devices_snapshot':
      devices = msg.devices || [];
      renderDeviceList();
      renderDeviceSelector();
      if (isTopAdmin) loadTopOverview();
      break;
    case 'device_state':
      if (msg.device) {
        const idx = devices.findIndex(d => d.id === msg.deviceId);
        if (idx >= 0) devices[idx] = msg.device;
        else devices.push(msg.device);
        renderDeviceList();
        renderDeviceSelector();
        if (currentDeviceId === msg.deviceId) updateOverview(msg.device);
      }
      break;
    case 'device_status':
      if (msg.deviceId === currentDeviceId) {
        if (msg.battery != null) updateBattery({ deviceId: msg.deviceId, level: msg.battery.level, charging: msg.battery.charging });
        if (msg.grants) updateGrants({ deviceId: msg.deviceId, grants: msg.grants });
      }
      break;
    case 'device_location':
      if (msg.deviceId === currentDeviceId && msg.location) addLocationToList(msg.location);
      break;
    case 'log':
      if (msg.entry) log(`[cmd] ${msg.entry.cmd}: ${msg.entry.ok ? 'OK' : 'FAIL'} ${msg.entry.result_summary || ''}`, msg.entry.ok ? 'info' : 'error');
      break;
    case 'res':
      if (msg.cmd === 'fs_list' && msg.ok && msg.data) renderFiles(msg.data);
      if (msg.cmd === 'fs_delete' || msg.cmd === 'fs_mkdir') refreshFiles();
      log(`Command ${msg.cmd}: ${msg.ok ? 'OK' : 'FAIL'} ${msg.data?.output || msg.err || ''}`, msg.ok ? 'info' : 'error');
      break;
    case 'screen_frame':
      renderScreenFrame(msg);
      break;
    case 'screen_state':
      updateScreenStatus({ msg: msg.streaming ? 'screen streaming active' : 'screen sharing off' });
      break;
    case 'screen_audio_state':
      // audio state updated
      break;
    case 'pairing_qr':
      openQrModal(msg.qr, msg.code);
      break;
  }
}

function sendAdmin(msg) {
  if (wsAdmin && wsAdmin.readyState === WebSocket.OPEN) {
    const payload = { ...msg };
    if (payload.type && !payload.t) { payload.t = payload.type; delete payload.type; }
    wsAdmin.send(JSON.stringify(payload));
    log(`→ ${payload.t || payload.type}`, 'debug');
  }
}

function renderDeviceList() {
  const list = $('#device-list');
  list.innerHTML = devices.map(d => `
    <div class="device-item${currentDeviceId === d.id ? ' active' : ''}" data-id="${d.id}">
      <div class="device-name">${escapeHtml(d.name)}</div>
      <div class="device-meta">
        <span>${escapeHtml(d.model)}</span>
        <span class="${d.online ? 'online' : 'offline'}">${d.online ? '● Online' : '○ Offline'}</span>
      </div>
      <div class="device-meta small">${d.lastSeen ? new Date(d.lastSeen).toLocaleString() : 'Never'}</div>
    </div>
  `).join('') || '<div class="small dim">No devices linked</div>';
  $$('.device-item', list).forEach(el => {
    el.onclick = () => selectDevice(el.dataset.id);
  });
}

function renderDeviceSelector() {
  const sel = $('#device-selector');
  const val = sel.value;
  sel.innerHTML = '<option value="">Select a device…</option>' +
    devices.map(d => `<option value="${d.id}">${escapeHtml(d.name)} (${d.online ? 'online' : 'offline'})</option>`).join('');
  sel.value = val || '';
  sel.disabled = devices.length === 0;
}

function selectDevice(id) {
  currentDeviceId = id;
  $$('.device-item').forEach(el => el.classList.toggle('active', el.dataset.id === id));
  $('#device-selector').value = id || '';
  $('#device-tabs').classList.toggle('hidden', !id);
  $('#no-device-selected').classList.toggle('hidden', !!id);
  if (id) {
    const d = devices.find(x => x.id === id);
    if (d) updateOverview(d);
    sendAdmin({ type: 'subscribe', deviceId: id });
    refreshFiles();
    loadLocations();
    loadLogs();
  }
  $('#screen-img').classList.add('hidden');
  $('#screen-placeholder').classList.remove('hidden');
  $('#screen-status').textContent = 'screen sharing off — click Start Mirror and approve on phone';
}

function updateOverview(d) {
  $('#overview-info').innerHTML = `
    <div><strong>Name:</strong> ${escapeHtml(d.name)}</div>
    <div><strong>Model:</strong> ${escapeHtml(d.model)}</div>
    <div><strong>Android:</strong> ${escapeHtml(d.androidVersion)}</div>
    <div><strong>SDK:</strong> ${d.sdkInt}</div>
    <div><strong>Status:</strong> <span class="${d.online ? 'online' : 'offline'}">${d.online ? 'Online' : 'Offline'}</span></div>
    <div><strong>Last seen:</strong> ${d.lastSeen ? new Date(d.lastSeen).toLocaleString() : 'Never'}</div>
    <div><strong>Grants:</strong> ${(d.grants || []).join(', ') || 'none'}</div>
  `;
  if (d.battery != null) {
    $('#overview-battery-fill').style.width = `${d.battery}%`;
    $('#overview-battery-info').textContent = `${d.battery}% ${d.charging ? '⚡' : ''}`;
  }
  if (d.grants) {
    $('#overview-grants').textContent = d.grants.join(', ') || 'none';
  }
}

function updateBattery(msg) {
  $('#overview-battery-fill').style.width = `${msg.level}%`;
  $('#overview-battery-info').textContent = `${msg.level}% ${msg.charging ? '⚡' : ''}`;
}

function updateGrants(msg) {
  $('#overview-grants').textContent = (msg.grants || []).join(', ') || 'none';
}

async function refreshFiles() {
  try {
    sendAdmin({ t: 'cmd', deviceId: currentDeviceId, cmd: 'fs_list', args: { path: filesCurrentPath } });
  } catch (e) { log('Files failed: ' + e.message, 'error'); }
}

function renderFiles(msg) {
  $('#files-breadcrumbs').innerHTML = (msg.path || '/').split('/').filter(Boolean).reduce((acc, part, i) => {
    const path = '/' + msg.path.split('/').filter(Boolean).slice(0, i + 1).join('/');
    return acc + `<span class="crumb" data-path="${path}">${escapeHtml(part)}</span> / `;
  }, '<span class="crumb" data-path="/">root</span> / ');
  $$('.crumb').forEach(el => el.onclick = () => { filesCurrentPath = el.dataset.path; refreshFiles(); });
  if (msg.path !== '/') {
    $('#files-up').onclick = () => { filesCurrentPath = msg.path.split('/').slice(0, -1).join('/') || '/'; refreshFiles(); };
  } else {
    $('#files-up').onclick = null;
  }

  const entries = [
    ...(msg.dirs || []).map(d => ({ ...d, type: 'dir' })),
    ...(msg.files || []).map(f => ({ ...f, type: 'file' }))
  ];
  const body = $('#files-body');
  body.innerHTML = entries.map(e => `
    <tr data-name="${escapeHtml(e.name)}" data-type="${e.type}" data-path="${escapeHtml(e.path)}">
      <td><span class="${e.type === 'dir' ? 'folder' : 'file'}">${escapeHtml(e.name)}</span></td>
      <td>${e.type === 'file' ? formatBytes(e.size) : ''}</td>
      <td>${e.modified ? new Date(e.modified).toLocaleString() : ''}</td>
      <td>
        ${e.type === 'file' ? `<button class="ghost btn-download" title="Download">⬇</button>` : ''}
        ${e.type === 'dir' ? `<button class="ghost btn-open" title="Open">→</button>` : ''}
        <button class="ghost btn-delete" title="Delete">🗑</button>
      </td>
    </tr>
  `).join('');
  $$('.btn-download', body).forEach(b => b.onclick = e => {
    const row = e.target.closest('tr');
    downloadFile(row.dataset.path, row.dataset.name);
  });
  $$('.btn-open', body).forEach(b => b.onclick = e => {
    const row = e.target.closest('tr');
    filesCurrentPath = row.dataset.path; refreshFiles();
  });
  $$('.btn-delete', body).forEach(b => b.onclick = e => {
    const row = e.target.closest('tr');
    if (confirm(`Delete ${row.dataset.name}?`)) {
      sendAdmin({ t: 'cmd', deviceId: currentDeviceId, cmd: 'fs_delete', args: { path: row.dataset.path } });
    }
  });
  $('#files-empty').classList.toggle('hidden', entries.length > 0);
}

function downloadFile(path, name) {
  sendAdmin({ t: 'cmd', deviceId: currentDeviceId, cmd: 'fs_read', args: { path, maxBytes: 2 * 1024 * 1024 } });
  const handler = (msg) => {
    if (msg.t === 'res' && msg.cmd === 'fs_read' && msg.ok && msg.data) {
      wsAdmin.removeEventListener('message', handler);
      const blob = new Blob([msg.data.text], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    }
  };
  wsAdmin.addEventListener('message', e => handler(JSON.parse(e.data)));
}

async function loadLocations() {
  try {
    const res = await api(`/api/devices/${currentDeviceId}/locations?limit=5`);
    renderLocations(res.locations || []);
  } catch (e) { log('Locations failed: ' + e.message, 'error'); }
}

function renderLocations(locs) {
  const list = $('#locations-list');
  list.innerHTML = locs.map(l => `
    <div class="location-item">
      <div class="loc-main">
        <strong>${escapeHtml(l.name || 'Unknown')}</strong>
        <span class="small dim">${new Date(l.timestamp).toLocaleString()}</span>
      </div>
      <div class="loc-coords small">lat ${l.latitude.toFixed(6)}, lng ${l.longitude.toFixed(6)} ${l.accuracy ? `±${l.accuracy}m` : ''}</div>
      <div class="loc-meta small dim">src: ${l.source} ${l.provider ? `(${l.provider})` : ''}</div>
    </div>
  `).join('') || '<div class="small dim">No location history</div>';
  $('#location-count').textContent = `${locs.length} locations`;
}

function addLocationToList(l) {
  const item = document.createElement('div');
  item.className = 'location-item';
  item.innerHTML = `
    <div class="loc-main"><strong>${escapeHtml(l.name || 'Live')}</strong> <span class="small dim">${new Date(l.timestamp).toLocaleString()}</span></div>
    <div class="loc-coords small">lat ${l.latitude.toFixed(6)}, lng ${l.longitude.toFixed(6)} ${l.accuracy ? `±${l.accuracy}m` : ''}</div>
    <div class="loc-meta small dim">src: ${l.source} ${l.provider ? `(${l.provider})` : ''}</div>
  `;
  $('#locations-list').prepend(item);
}

function renderScreenFrame(msg) {
  const img = $('#screen-img');
  const placeholder = $('#screen-placeholder');
  const src = `data:image/jpeg;base64,${msg.b64}`;
  img.src = src;
  if (img.classList.contains('hidden')) {
    img.classList.remove('hidden');
    placeholder.classList.add('hidden');
  }
  updateScreenStatus({ msg: `streaming ${msg.width}×${msg.height}` });
}

function updateScreenStatus(msg) {
  $('#screen-status').textContent = msg.msg || msg.status;
}

function handleCmdResult(msg) {
  log(`Command ${msg.cmd}: ${msg.ok ? 'OK' : 'FAIL'} ${msg.output || ''}`, msg.ok ? 'info' : 'error');
  if (msg.cmd === 'files') refreshFiles();
}

async function loadLogs() {
  try {
    const res = await api(`/api/devices/${currentDeviceId}/logs`);
    renderLogs(res.logs || []);
  } catch (e) { log('Logs failed: ' + e.message, 'error'); }
}

function renderLogs(entries) {
  $('#logs-content').innerHTML = (entries || []).map(e => `<div class="log-entry">${escapeHtml(e)}</div>`).join('');
}

// Top Admin (REST API)
async function loadTopOverview() {
  if (!isTopAdmin) return;
  try {
    const res = await api('/api/top-admin/overview');
    renderTopOverview(res);
  } catch (e) { log('Top overview failed: ' + e.message, 'error'); }
}

async function loadTopAdmins() {
  if (!isTopAdmin) return;
  try {
    const res = await api('/api/top-admin/users');
    renderTopAdmins(res.users || []);
  } catch (e) { log('Top admins failed: ' + e.message, 'error'); }
}

async function loadTopDevices() {
  if (!isTopAdmin) return;
  try {
    const res = await api('/api/top-admin/devices');
    renderTopDevices(res.devices || []);
  } catch (e) { log('Top devices failed: ' + e.message, 'error'); }
}

async function loadTopAudit() {
  if (!isTopAdmin) return;
  try {
    const res = await api('/api/top-admin/audit');
    renderTopAudit(res.entries || []);
  } catch (e) { log('Top audit failed: ' + e.message, 'error'); }
}

function renderTopOverview(msg) {
  $('#top-overview').innerHTML = `
    <div><strong>Total Devices:</strong> ${msg.totalDevices}</div>
    <div><strong>Online Devices:</strong> ${msg.onlineDevices}</div>
    <div><strong>Total Admins:</strong> ${msg.totalAdmins}</div>
    <div><strong>Server Uptime:</strong> ${formatUptime(msg.uptime)}</div>
    <div><strong>DB Size:</strong> ${formatBytes(msg.dbSize)}</div>
  `;
}

function renderTopAdmins(admins) {
  $('#top-admins-list').innerHTML = admins.map(a => `
    <div class="admin-item">
      <div><strong>${escapeHtml(a.email)}</strong> ${a.isTopAdmin ? '<span class="badge top">Top Admin</span>' : ''}</div>
      <div class="small dim">Created: ${new Date(a.createdAt).toLocaleString()} | Devices: ${a.deviceCount}</div>
      ${!a.isTopAdmin ? `<button class="ghost btn-remove-admin" data-id="${a.id}">Remove</button>` : ''}
    </div>
  `).join('');
  $$('.btn-remove-admin').forEach(b => b.onclick = async () => {
    if (confirm('Remove this admin?')) {
      try {
        await api(`/api/top-admin/users/${b.dataset.id}`, { method: 'DELETE' });
        loadTopAdmins();
      } catch (e) { log('Remove admin failed: ' + e.message, 'error'); }
    }
  });
}

function renderTopDevices(devs) {
  $('#top-devices-list').innerHTML = devs.map(d => `
    <div class="device-item${d.online ? '' : ' offline'}">
      <div class="device-name">${escapeHtml(d.name)} <span class="small dim">(${escapeHtml(d.adminEmail)})</span></div>
      <div class="device-meta">${escapeHtml(d.model)} | Android ${escapeHtml(d.androidVersion)} | ${d.online ? '<span class="online">Online</span>' : '<span class="offline">Offline</span>'}</div>
      <div class="device-meta small">Last seen: ${d.lastSeen ? new Date(d.lastSeen).toLocaleString() : 'Never'}</div>
      <button class="ghost btn-remove-device" data-id="${d.id}">Unlink Device</button>
    </div>
  `).join('');
  $$('.btn-remove-device').forEach(b => b.onclick = async () => {
    if (confirm('Unlink this device from its admin?')) {
      try {
        await api(`/api/top-admin/devices/${b.dataset.id}`, { method: 'DELETE' });
        loadTopDevices();
      } catch (e) { log('Unlink device failed: ' + e.message, 'error'); }
    }
  });
}

function renderTopAudit(entries) {
  $('#top-audit-list').innerHTML = (entries || []).map(e => `
    <div class="log-entry"><strong>${new Date(e.timestamp).toLocaleString()}</strong> [${e.adminEmail}] ${escapeHtml(e.action)} ${e.target ? `→ ${escapeHtml(e.target)}` : ''} ${e.details ? `: ${escapeHtml(e.details)}` : ''}</div>
  `).join('');
}

// Auth
async function login(email, password) {
  const res = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  token = res.token;
  localStorage.setItem('phonelink_token', token);
  isTopAdmin = res.isTopAdmin || false;
  $('#user-email').textContent = email;
  $('#top-admin-panel').classList.toggle('hidden', !isTopAdmin);
  showScreen('app-screen');
  wsConnectAdmin();
}

function logout() {
  token = '';
  localStorage.removeItem('phonelink_token');
  isTopAdmin = false;
  if (wsAdmin) { wsAdmin.close(); wsAdmin = null; }
  devices = [];
  currentDeviceId = null;
  showScreen('login-screen');
}

// Helpers
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function formatBytes(b) {
  if (!b && b !== 0) return '';
  const u = ['B','KB','MB','GB']; let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toFixed(i ? 1 : 0)} ${u[i]}`;
}
function formatUptime(ms) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${d}d ${h}h ${m}m`;
}

// Event bindings
document.addEventListener('DOMContentLoaded', () => {
  if (token) {
    // validate token by fetching profile
    api('/api/auth/me').then(r => {
      isTopAdmin = r.isTopAdmin || false;
      $('#user-email').textContent = r.email;
      $('#top-admin-panel').classList.toggle('hidden', !isTopAdmin);
      showScreen('app-screen');
      wsConnectAdmin();
    }).catch(() => logout());
  } else {
    showScreen('login-screen');
  }

  // Login form
  $('#login-form').onsubmit = async e => {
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

  // Logout
  $('#btn-logout').onclick = logout;

  // Device selector
  $('#device-selector').onchange = e => selectDevice(e.target.value || null);

  // Tabs
  $$('.tab').forEach(b => b.onclick = () => showTab(b.dataset.tab));
  $$('.top-tab').forEach(b => b.onclick = () => showTopTab(b.dataset.topTab));

  // Add device (pairing QR via REST API)
  $('#btn-add-device').onclick = async () => {
    try {
      const res = await api('/api/pairing/init', { method: 'POST' });
      openQrModal(res.qr, res.code);
    } catch (e) { log('Pairing init failed: ' + e.message, 'error'); }
  };

  // Link device by token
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
      log(`Device linked: ${res.device?.name || res.device?.id}`, 'info');
      $('#link-token-form').classList.add('hidden');
      $('#link-token-input').value = '';
      $('#link-token-alias').value = '';
    } catch (e) {
      $('#link-token-error').textContent = e.message;
    } finally {
      $('#btn-link-token-submit').disabled = false;
    }
  };
  // Allow submitting with Enter in the token input
  $('#link-token-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') $('#btn-link-token-submit').click();
  });

  // Overview actions
  $('#overview-refresh-battery').onclick = async () => {
    try {
      const res = await api(`/api/devices/${currentDeviceId}/command`, {
        method: 'POST', body: JSON.stringify({ cmd: 'battery' })
      });
      if (res.data?.battery) updateBattery({ level: res.data.battery.level, charging: res.data.battery.charging });
    } catch (e) { log('Battery refresh failed: ' + e.message, 'error'); }
  };
  $('#overview-lock').onclick = () => sendAdmin({ type: 'cmd', deviceId: currentDeviceId, cmd: 'lock' });
  $('#overview-wake').onclick = () => sendAdmin({ type: 'cmd', deviceId: currentDeviceId, cmd: 'wake' });
  $('#overview-ring').onclick = () => sendAdmin({ type: 'cmd', deviceId: currentDeviceId, cmd: 'ring', args: { duration: 30 } });
  $('#overview-ring-stop').onclick = () => sendAdmin({ type: 'cmd', deviceId: currentDeviceId, cmd: 'ring_stop' });

  // Files
  $('#files-refresh').onclick = refreshFiles;
  $('#files-mkdir').onclick = async () => {
    const name = prompt('Folder name:');
    if (name) {
      sendAdmin({ t: 'cmd', deviceId: currentDeviceId, cmd: 'fs_mkdir', args: { path: filesCurrentPath + '/' + name } });
    }
  };
  $('#files-upload').onclick = () => $('#files-input').click();
  $('#files-input').onchange = e => {
    const files = [...e.target.files];
    const form = new FormData();
    files.forEach(f => form.append('files', f));
    form.append('path', filesCurrentPath);
    fetch(`${API_BASE}/api/devices/${currentDeviceId}/files/upload?token=${encodeURIComponent(token)}`, { method: 'POST', body: form })
      .then(r => r.json()).then(() => { refreshFiles(); $('#files-input').value = ''; });
  };

  // Location
  $('#locate-current').onclick = async () => {
    try {
      await api(`/api/devices/${currentDeviceId}/command`, {
        method: 'POST', body: JSON.stringify({ cmd: 'locate' })
      });
    } catch (e) { log('Locate failed: ' + e.message, 'error'); }
  };
  $('#locate-refresh').onclick = loadLocations;

  // Screen mirror
  $('#screen-start').onclick = async () => {
    try {
      await api(`/api/devices/${currentDeviceId}/command`, {
        method: 'POST',
        body: JSON.stringify({
          cmd: 'screen_start',
          args: {
            width: +$('#screen-resolution').value,
            fps: +$('#screen-fps').value,
            quality: +$('#screen-quality').value,
            audio: $('#screen-audio').checked
          }
        })
      });
      // Subscribe to screen frames over the admin WebSocket
      sendAdmin({ t: 'subscribe_screen', deviceId: currentDeviceId });
      updateScreenStatus({ msg: 'screen_start sent — approve on phone, frames will appear here' });
    } catch (e) { log('Screen start failed: ' + e.message, 'error'); }
  };
  $('#screen-stop').onclick = async () => {
    try {
      await api(`/api/devices/${currentDeviceId}/command`, {
        method: 'POST', body: JSON.stringify({ cmd: 'screen_stop' })
      });
    } catch (e) { log('Screen stop failed: ' + e.message, 'error'); }
    sendAdmin({ t: 'subscribe_screen', deviceId: null }); // unsubscribe
    $('#screen-img').classList.add('hidden');
    $('#screen-placeholder').classList.remove('hidden');
    $('#screen-status').textContent = 'screen sharing off';
  };
  // Config changes require screen restart
  ['screen-resolution', 'screen-fps', 'screen-quality', 'screen-audio'].forEach(id => {
    $(`#${id}`).onchange = () => {
      // Config applied on next screen_start
    };
  });
  $('#screen-apply').onclick = () => {
    log('Config changes apply on next screen start', 'info');
  };
  $('#screen-shot').onclick = () => {
    sendAdmin({ t: 'screen_frame_get', deviceId: currentDeviceId, id: Date.now() });
    // Handle one-shot response
    const handler = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.t === 'screen_frame_get') {
        wsAdmin.removeEventListener('message', handler);
        if (msg.ok && msg.frame?.b64) {
          renderScreenFrame(msg.frame);
          log('Screenshot captured', 'info');
        } else {
          log('Screenshot failed: ' + (msg.err || 'no frame'), 'error');
        }
      }
    };
    wsAdmin.addEventListener('message', handler);
    setTimeout(() => wsAdmin.removeEventListener('message', handler), 10000);
  };
  $('#screen-full').onclick = () => {
    const img = $('#screen-img');
    if (img.requestFullscreen) img.requestFullscreen();
  };

  // Screen controls
  $$('.screen-controls button[data-skey]').forEach(b => b.onclick = () => {
    sendAdmin({ type: 'cmd', deviceId: currentDeviceId, cmd: 'key', args: { key: b.dataset.skey } });
  });
  $('#screen-audio-mute').onchange = e => sendAdmin({ type: 'cmd', deviceId: currentDeviceId, cmd: 'audio_mute', args: { mute: e.target.checked } });
  $('#screen-audio-volume').oninput = e => sendAdmin({ type: 'cmd', deviceId: currentDeviceId, cmd: 'audio_volume', args: { volume: +e.target.value } });
  $('#btn-screen-text').onclick = () => {
    const text = $('#screen-text').value;
    if (text) sendAdmin({ type: 'cmd', deviceId: currentDeviceId, cmd: 'text', args: { text } });
  };

  // Security
  $('#sec-apply-rules').onclick = () => sendAdmin({
    type: 'cmd', deviceId: currentDeviceId, cmd: 'password_rules',
    args: { minLength: +$('#sec-min-length').value, pinOnly: $('#sec-pin-only').checked }
  });
  $('#sec-set-pin').onclick = () => {
    const pin = $('#sec-new-pin').value;
    if (pin.length < 4) return alert('PIN too short');
    sendAdmin({ type: 'cmd', deviceId: currentDeviceId, cmd: 'set_pin', args: { pin } });
  };
  $('#sec-shutdown').onclick = () => {
    if (confirm('Shut down the phone?')) sendAdmin({ type: 'cmd', deviceId: currentDeviceId, cmd: 'shutdown' });
  };
  $('#sec-wipe').onclick = () => {
    const d = devices.find(x => x.id === currentDeviceId);
    if (d) openWipeModal(d.name);
  };
  $('#wipe-confirm-btn').onclick = () => {
    const deviceName = $('#wipe-device-name').value;
    const password = $('#wipe-admin-password').value;
    const modal = $('#wipe-confirm-modal');
    if (deviceName !== modal.dataset.deviceName) return alert('Device name mismatch');
    if (!password) return alert('Enter admin password');
    sendAdmin({ type: 'cmd', deviceId: modal.dataset.deviceId, cmd: 'wipe', args: { confirmName: deviceName, adminPassword: password } });
    closeWipeModal();
  };
  $('#sec-send-toast').onclick = () => {
    const msg = $('#sec-toast').value;
    if (msg) sendAdmin({ type: 'cmd', deviceId: currentDeviceId, cmd: 'toast', args: { message: msg } });
  };

  // Logs
  $('#logs-clear').onclick = () => $('#logs-content').innerHTML = '';

  // Modals
  $('#modal-close').onclick = closeModal;
  $('#modal').onclick = e => { if (e.target === $('#modal')) closeModal(); };
  $('#qr-modal').onclick = e => { if (e.target === $('#qr-modal')) closeQrModal(); };
  $('#wipe-confirm-modal').onclick = e => { if (e.target === $('#wipe-confirm-modal')) closeWipeModal(); };

  // Screen mirror touch/click → tap on phone
  $('#screen-img').addEventListener('click', (e) => {
    const img = e.currentTarget;
    const rect = img.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    sendAdmin({ type: 'cmd', deviceId: currentDeviceId, cmd: 'tap', args: { x: nx, y: ny, normalized: true } });
  });

  // Keyboard shortcuts for screen
  document.addEventListener('keydown', e => {
    if ($('#tab-mirror').classList.contains('hidden')) return;
    const map = { 'Escape': 'back', 'Home': 'home', 'Meta': 'home', 'Tab': 'recents' };
    if (map[e.key]) sendAdmin({ type: 'cmd', deviceId: currentDeviceId, cmd: 'key', args: { key: map[e.key] } });
  });
});