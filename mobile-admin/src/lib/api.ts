import { normalizeServerUrl } from './storage';

export type ApiUser = {
  id: string;
  email: string;
  name: string;
  role: 'top_admin' | 'admin';
  isActive?: boolean;
  createdAt?: number;
  deviceCount?: number;
  onlineCount?: number;
};

export type LocationRecord = {
  id: number;
  deviceId: string;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  altitude: number | null;
  speed: number | null;
  heading: number | null;
  source: string;
  maps: { open: string; embed: string };
  recordedAt: number;
};

export type ManagedDevice = {
  id: string;
  adminId: string;
  adminEmail?: string;
  adminName?: string;
  alias: string | null;
  name: string | null;
  model: string | null;
  brand: string | null;
  os: string | null;
  osVersion: string | null;
  sdk: number | null;
  grants: {
    admin?: boolean;
    deviceOwner?: boolean;
    storage?: boolean;
    accessibility?: boolean;
    location?: boolean;
    backgroundLocation?: boolean;
    batteryUnrestricted?: boolean;
  };
  battery: { level: number; charging: boolean; lowPower?: boolean } | null;
  network: { type?: string; online?: boolean; ip?: string[] } | null;
  ip: string | null;
  isOnline: boolean;
  lastSeenAt: number | null;
  pairedAt: number;
  lastLocations?: LocationRecord[];
  policy?: {
    minLength: number | null;
    pinOnly: boolean;
    quality: string | null;
    passwordLocked: boolean;
    updatedAt: number;
  } | null;
};

export type CommandLogItem = {
  id: number;
  deviceId: string;
  deviceModel?: string;
  deviceAlias?: string;
  actorEmail: string | null;
  actorRole: string | null;
  cmd: string;
  args: Record<string, unknown>;
  ok: boolean | null;
  resultSummary: string | null;
  error: string | null;
  createdAt: number;
};

async function request<T>(
  serverUrl: string,
  path: string,
  options: { method?: string; body?: unknown; token?: string | null } = {},
): Promise<T> {
  const base = normalizeServerUrl(serverUrl);
  if (!base) throw new Error('Server URL is required');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  const res = await fetch(`${base}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }
  if (!res.ok) {
    throw new Error(String(json.error || `Request failed (${res.status})`));
  }
  return json as T;
}

export const api = {
  getInfo(serverUrl: string) {
    return request<{ version: number; topAdminEmail: string; allowRegistration: boolean }>(serverUrl, '/api/info');
  },

  checkDeviceRegistration(serverUrl: string, deviceToken: string) {
    return request<{ registered: true; deviceId: string; name: string | null; model: string | null; adminEmail: string | null }>(
      serverUrl,
      '/api/device/me',
      { token: deviceToken },
    );
  },

  registerAdmin(serverUrl: string, body: { email: string; name: string; password: string }) {
    return request<{ user: ApiUser; token: string }>(serverUrl, '/api/auth/register', {
      method: 'POST',
      body,
    });
  },

  loginAdmin(serverUrl: string, body: { email: string; password: string }) {
    return request<{ user: ApiUser; token: string }>(serverUrl, '/api/auth/login', {
      method: 'POST',
      body,
    });
  },

  initPairing(serverUrl: string, deviceMeta: Record<string, unknown>, deviceId?: string) {
    return request<{
      pairingId: string;
      pairingToken: string;
      deviceId: string;
      expiresAt: number;
      qrPayload: string;
      qr: string;
    }>(serverUrl, '/api/pairing/init', {
      method: 'POST',
      body: { serverUrl: normalizeServerUrl(serverUrl), deviceId, deviceMeta },
    });
  },

  pollPairingStatus(serverUrl: string, pairingId: string, token: string) {
    return request<{ status: 'pending' | 'claimed' | 'expired'; deviceId?: string; deviceToken?: string }>(
      serverUrl,
      `/api/pairing/status/${encodeURIComponent(pairingId)}?token=${encodeURIComponent(token)}`,
    );
  },

  claimPairing(serverUrl: string, token: string, pairingToken: string, alias?: string) {
    return request<{ device: ManagedDevice }>(serverUrl, '/api/pairing/claim', {
      method: 'POST',
      token,
      body: { pairingToken, alias },
    });
  },

  createAdminInvite(serverUrl: string, token: string, alias?: string) {
    return request<{
      inviteId: string;
      inviteToken: string;
      expiresAt: number;
      qrPayload: string;
      qr: string;
    }>(serverUrl, '/api/pairing/admin-invite', {
      method: 'POST',
      token,
      body: { serverUrl: normalizeServerUrl(serverUrl), alias },
    });
  },

  /* DISABLED: Device Owner QR provisioning deferred to a future release.
  createProvisioningQr(
    serverUrl: string,
    token: string,
    options?: { alias?: string; wifiSsid?: string; wifiPassword?: string; wifiHidden?: boolean },
  ) {
    return request<{
      qr: string;
      qrPayload: string;
      apkUrl: string;
      apkFile: string;
      apkSize: number;
      apkChecksum: string;
      signatureChecksum: string | null;
      versionName: string | null;
      versionCode: number | null;
      publishedAt: number | null;
      inviteId: string;
      expiresAt: number;
      component: string;
      packageName: string;
      warning: string | null;
    }>(serverUrl, '/api/provisioning/qr', {
      method: 'POST',
      token,
      body: {
        serverUrl: normalizeServerUrl(serverUrl),
        alias: options?.alias,
        wifiSsid: options?.wifiSsid,
        wifiPassword: options?.wifiPassword,
        wifiHidden: options?.wifiHidden,
      },
    });
  },
  */

  getAdminInviteStatus(serverUrl: string, token: string, inviteId: string) {
    return request<{
      inviteId: string;
      status: 'pending' | 'claimed' | 'expired';
      deviceId: string | null;
      expiresAt: number;
    }>(serverUrl, `/api/pairing/admin-invite/${encodeURIComponent(inviteId)}`, { token });
  },

  listDevices(serverUrl: string, token: string) {
    return request<{ devices: ManagedDevice[] }>(serverUrl, '/api/devices', { token });
  },

  getDeviceDetail(serverUrl: string, token: string, deviceId: string) {
    return request<{
      device: ManagedDevice;
      locations: LocationRecord[];
      policy: ManagedDevice['policy'];
      logs: CommandLogItem[];
    }>(serverUrl, `/api/devices/${encodeURIComponent(deviceId)}`, { token });
  },

  getDeviceLocations(serverUrl: string, token: string, deviceId: string, limit = 5) {
    return request<{ deviceId: string; locations: LocationRecord[] }>(
      serverUrl,
      `/api/devices/${encodeURIComponent(deviceId)}/locations?limit=${limit}`,
      { token },
    );
  },

  sendCommand<T = unknown>(
    serverUrl: string,
    token: string,
    deviceId: string,
    cmd: string,
    args: Record<string, unknown> = {},
    confirmPassword?: string,
    timeoutMs?: number,
  ) {
    return request<{ ok: boolean; cmd: string; data: T }>(
      serverUrl,
      `/api/devices/${encodeURIComponent(deviceId)}/command`,
      {
        method: 'POST',
        token,
        body: { cmd, args, confirmPassword, ...(timeoutMs ? { timeoutMs } : {}) },
      },
    ).then((r) => r.data);
  },

  renameDevice(serverUrl: string, token: string, deviceId: string, alias: string) {
    return request<{ device: ManagedDevice }>(serverUrl, `/api/devices/${encodeURIComponent(deviceId)}`, {
      method: 'PATCH',
      token,
      body: { alias },
    });
  },

  deleteDevice(serverUrl: string, token: string, deviceId: string) {
    return request<{ ok: boolean }>(serverUrl, `/api/devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
      token,
    });
  },

  topAdminOverview(serverUrl: string, token: string) {
    return request<{
      totalAdmins: number;
      totalDevices: number;
      onlineDevices: number;
      offlineDevices: number;
      recentAudit: CommandLogItem[];
    }>(serverUrl, '/api/top-admin/overview', { token });
  },

  topAdminUsers(serverUrl: string, token: string) {
    return request<{ users: ApiUser[] }>(serverUrl, '/api/top-admin/users', { token });
  },

  topAdminSetUserActive(serverUrl: string, token: string, userId: string, isActive: boolean) {
    return request<{ user: ApiUser }>(serverUrl, `/api/top-admin/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      token,
      body: { isActive },
    });
  },

  topAdminAudit(serverUrl: string, token: string, limit = 100) {
    return request<{ audit: CommandLogItem[] }>(serverUrl, `/api/top-admin/audit?limit=${limit}`, { token });
  },
};
