import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/** Fixed production server — customers never type a URL. */
export const DEFAULT_SERVER_URL = 'https://phonelink.fikashop.app';

export type StoredSession = {
  serverUrl: string;
  adminToken: string | null;
  adminUser: {
    id: string;
    email: string;
    name: string;
    role: 'top_admin' | 'admin';
  } | null;
};

const KEYS = {
  serverUrl: 'phonelink.admin.serverUrl',
  adminUser: 'phonelink.admin.adminUser',
  adminToken: 'phonelink_admin_token',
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
  const [entries, adminToken] = await Promise.all([
    AsyncStorage.multiGet([KEYS.serverUrl, KEYS.adminUser]),
    getSecure(KEYS.adminToken),
  ]);

  const map = new Map(entries);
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
    serverUrl: map.get(KEYS.serverUrl) || '',
    adminToken,
    adminUser,
  };
}

export async function saveAdminAuth(
  serverUrl: string,
  token: string,
  user: NonNullable<StoredSession['adminUser']>,
) {
  await Promise.all([
    AsyncStorage.multiSet([
      [KEYS.serverUrl, normalizeServerUrl(serverUrl)],
      [KEYS.adminUser, JSON.stringify(user)],
    ]),
    setSecure(KEYS.adminToken, token),
  ]);
}

export async function clearAdminAuth() {
  await Promise.all([
    AsyncStorage.multiRemove([KEYS.adminUser]),
    setSecure(KEYS.adminToken, null),
  ]);
}

export async function resetAllSession() {
  await Promise.all([
    AsyncStorage.multiRemove([KEYS.serverUrl, KEYS.adminUser]),
    setSecure(KEYS.adminToken, null),
  ]);
}
