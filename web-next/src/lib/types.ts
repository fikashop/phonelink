export interface DeviceBattery {
  level?: number;
  charging?: boolean;
  lowPower?: boolean;
  plugged?: string;
  [key: string]: unknown;
}

export interface Device {
  id: string;
  alias?: string | null;
  name?: string | null;
  model?: string | null;
  brand?: string | null;
  os?: string | null;
  osVersion?: string | null;
  sdk?: number | null;
  isOnline: boolean;
  online?: boolean;
  ip?: string | null;
  network?: { type?: string; online?: boolean; validated?: boolean; [key: string]: unknown } | null;
  battery?: DeviceBattery | null;
  grants?: Record<string, unknown> | null;
  adminEmail?: string | null;
  lastSeenAt?: number | string | null;
  pairedAt?: number | string | null;
  appVersion?: string | null;
  [key: string]: unknown;
}

export interface ConsoleUser {
  id: string;
  email: string;
  name?: string;
  role: 'top_admin' | 'admin' | string;
  isTopAdmin: boolean;
}

export interface LocationFix {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  altitude?: number | null;
  source?: string | null;
  recordedAt?: number | string | null;
  capturedAt?: number | string | null;
  maps?: { open?: string; embed?: string } | null;
  [key: string]: unknown;
}

export type WsMessage = Record<string, any>;
