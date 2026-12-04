import { Platform } from 'react-native';
import * as Location from 'expo-location';

import PhoneLink, { type ClientServiceStatus, type GrantsStatus, type ClientConfig } from '@/native/phonelink';
import { httpToWsUrl } from './storage';

const EMPTY_GRANTS: GrantsStatus = {
  admin: false,
  deviceOwner: false,
  storage: false,
  accessibility: false,
  location: false,
  backgroundLocation: false,
  batteryUnrestricted: false,
};

export function readNativeGrants(): GrantsStatus {
  if (Platform.OS !== 'android') return EMPTY_GRANTS;
  try {
    return PhoneLink.getGrants();
  } catch {
    return EMPTY_GRANTS;
  }
}

export function readClientServiceStatus(): ClientServiceStatus {
  if (Platform.OS !== 'android') {
    return { running: false, wsConnected: false, lastError: null, lastConnectedAt: 0 };
  }
  try {
    return PhoneLink.clientServiceStatus();
  } catch {
    return { running: false, wsConnected: false, lastError: null, lastConnectedAt: 0 };
  }
}

export function getClientConfig(): ClientConfig {
  if (Platform.OS !== 'android') {
    return { role: null, registered: false, deviceToken: null, deviceId: null, wsUrl: null, screenWsUrl: null };
  }
  try {
    return PhoneLink.getClientConfig();
  } catch {
    return { role: null, registered: false, deviceToken: null, deviceId: null, wsUrl: null, screenWsUrl: null };
  }
}

export function startNativeClientService(
  serverUrl: string,
  deviceId: string,
  deviceToken: string,
  forceReconnect = false,
) {
  if (Platform.OS !== 'android') return;
  const wsUrl = httpToWsUrl(serverUrl, '/ws/device');
  const screenWsUrl = httpToWsUrl(serverUrl, '/ws/screen');
  PhoneLink.configureClientService('client', wsUrl, screenWsUrl, deviceToken, deviceId, true);
  // Only tear down an existing socket when the configuration actually changed
  // (new token/device). Normal startup/reload must not force a reconnect — doing
  // so creates overlapping sockets and makes the server flap the device offline.
  PhoneLink.startClientService(forceReconnect);
}

export function stopNativeClientService() {
  if (Platform.OS !== 'android') return;
  try {
    PhoneLink.clearClientServiceConfig();
  } catch {
    // ignore if native module missing
  }
}

export async function requestLocationPermissions(): Promise<boolean> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (!fg.granted) return false;
  if (Platform.OS === 'android') {
    await Location.requestBackgroundPermissionsAsync().catch(() => undefined);
  }
  return true;
}
