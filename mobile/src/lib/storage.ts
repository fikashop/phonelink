import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

export type AppRole = 'client' | 'admin';

/** Fixed production server — customers never type a URL. */
export const DEFAULT_SERVER_URL = 'https://phonelink.fikashop.app';

export type StoredSession = {
  role: AppRole | null;
  serverUrl: string;
  adminToken: string | null;
  adminUser: {
    id: string;
    email: string;
    name: string;
    role: 'top_admin' | 'admin';
  } | null;
  clientRegistered: boolean;
  clientDeviceId: string | null;
  clientDeviceToken: string | null;
  clientAdminEmail: string | null;
  pendingPairingId: string | null;
  pendingPairingToken: string | null;
  pendingInviteToken: string | null;
};

const KEYS = {
  role: 'phonelink.v2.role',
  serverUrl: 'phonelink.v2.serverUrl',
  adminUser: 'phonelink.v2.adminUser',
  clientRegistered: 'phonelink.v2.clientRegistered',
  clientDeviceId: 'phonelink.v2.clientDeviceId',
  clientAdminEmail: 'phonelink.v2.clientAdminEmail',
  pendingPairingId: 'phonelink.v2.pendingPairingId',
  pendingPairingToken: 'phonelink.v2.pendingPairingToken',
  pendingInviteToken: 'phonelink.v2.pendingInviteToken',
  adminToken: 'phonelink_v2_admin_token',
  clientDeviceToken: 'phonelink_v2_device_token',
};

async function setSecure(key: string, value: string | null) {
  if (Platform.OS === 'web') {
    if (value == null) await AsyncStorage.removeItem(key);
    else await AsyncStorage.setItem(key, value);
    return;
  }
  if (value == null) {
    await SecureStore.deleteItemAsync(key).catch(() => undefined);
  } else {
    await SecureStore.setItemAsync(key, value);
  }
}

async function getSecure(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    return AsyncStorage.getItem(key);
  }
  return SecureStore.getItemAsync(key).catch(() => null);
}

export function normalizeServerUrl(raw: string): string {
  let s = raw.trim().replace(/\/+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) {
    s = `http://${s}`;
  }
  return s;
}

export function httpToWsUrl(serverUrl: string, pathname: string): string {
  const normalized = normalizeServerUrl(serverUrl);
  const wsBase = normalized.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  return `${wsBase}${pathname.startsWith('/') ? pathname : `/${pathname}`}`;
}

export async function loadStoredSession(): Promise<StoredSession> {
  const [entries, adminToken, clientDeviceToken] = await Promise.all([
    AsyncStorage.multiGet([
      KEYS.role,
      KEYS.serverUrl,
      KEYS.adminUser,
      KEYS.clientRegistered,
      KEYS.clientDeviceId,
      KEYS.clientAdminEmail,
      KEYS.pendingPairingId,
      KEYS.pendingPairingToken,
      KEYS.pendingInviteToken,
    ]),
    getSecure(KEYS.adminToken),
    getSecure(KEYS.clientDeviceToken),
  ]);

  const map = new Map(entries);
  const rawRole = map.get(KEYS.role);
  const role: AppRole | null = rawRole === 'client' || rawRole === 'admin' ? rawRole : null;
  let adminUser: StoredSession['adminUser'] = null;
  const rawUser = map.get(KEYS.adminUser);
  if (rawUser) {
    try {
      adminUser = JSON.parse(rawUser);
    } catch {
      adminUser = null;
    }
  }

  return {
    role,
    serverUrl: map.get(KEYS.serverUrl) || '',
    adminToken,
    adminUser,
    clientRegistered: map.get(KEYS.clientRegistered) === '1',
    clientDeviceId: map.get(KEYS.clientDeviceId) || null,
    clientDeviceToken,
    clientAdminEmail: map.get(KEYS.clientAdminEmail) || null,
    pendingPairingId: map.get(KEYS.pendingPairingId) || null,
    pendingPairingToken: map.get(KEYS.pendingPairingToken) || null,
    pendingInviteToken: map.get(KEYS.pendingInviteToken) || null,
  };
}

export async function saveRoleAndServer(role: AppRole, serverUrl: string) {
  await AsyncStorage.multiSet([
    [KEYS.role, role],
    [KEYS.serverUrl, normalizeServerUrl(serverUrl)],
  ]);
}

export async function saveAdminAuth(
  serverUrl: string,
  token: string,
  user: NonNullable<StoredSession['adminUser']>,
) {
  await Promise.all([
    AsyncStorage.multiSet([
      [KEYS.role, 'admin'],
      [KEYS.serverUrl, normalizeServerUrl(serverUrl)],
      [KEYS.adminUser, JSON.stringify(user)],
    ]),
    setSecure(KEYS.adminToken, token),
  ]);
}

export async function saveClientPaired(
  serverUrl: string,
  deviceId: string,
  deviceToken: string,
  adminEmail: string | null,
) {
  await Promise.all([
    AsyncStorage.multiSet([
      [KEYS.role, 'client'],
      [KEYS.serverUrl, normalizeServerUrl(serverUrl)],
      [KEYS.clientRegistered, '1'],
      [KEYS.clientDeviceId, deviceId],
      [KEYS.clientAdminEmail, adminEmail || ''],
    ]),
    setSecure(KEYS.clientDeviceToken, deviceToken),
  ]);
}

export async function savePendingPairing(pairingId: string, pairingToken: string) {
  await AsyncStorage.multiSet([
    [KEYS.pendingPairingId, pairingId],
    [KEYS.pendingPairingToken, pairingToken],
  ]);
}

export async function clearPendingPairing() {
  await AsyncStorage.multiRemove([KEYS.pendingPairingId, KEYS.pendingPairingToken, KEYS.pendingInviteToken]);
}

export async function savePendingInvite(inviteToken: string) {
  await AsyncStorage.setItem(KEYS.pendingInviteToken, inviteToken);
}

export async function clearAdminAuth() {
  await Promise.all([
    AsyncStorage.multiRemove([KEYS.adminUser]),
    setSecure(KEYS.adminToken, null),
  ]);
}

export async function resetAllSession() {
  await Promise.all([
    AsyncStorage.multiRemove([
      KEYS.role,
      KEYS.serverUrl,
      KEYS.adminUser,
      KEYS.clientRegistered,
      KEYS.clientDeviceId,
      KEYS.clientAdminEmail,
      KEYS.pendingPairingId,
      KEYS.pendingPairingToken,
      KEYS.pendingInviteToken,
    ]),
    setSecure(KEYS.adminToken, null),
    setSecure(KEYS.clientDeviceToken, null),
  ]);
}
