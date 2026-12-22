import type { Device, LocationFix } from './types';

export function deviceName(d: Device | null | undefined): string {
  if (!d) return 'Device';
  return (d.alias || d.model || d.name || d.id) as string;
}

export function normalizeDevice(raw: any): Device {
  const d: Device = { ...(raw || {}) };
  d.isOnline = Boolean(d.isOnline ?? d.online);
  d.online = d.isOnline;
  d.lastSeenAt = (d.lastSeenAt ?? (d as any).lastSeen ?? null) as Device['lastSeenAt'];
  d.osVersion = (d.osVersion ?? (d as any).androidVersion ?? null) as Device['osVersion'];
  d.sdk = (d.sdk ?? (d as any).sdkInt ?? null) as Device['sdk'];
  const grants = d.grants as any;
  if (Array.isArray(grants)) {
    const map: Record<string, unknown> = {};
    grants.forEach((k: any) => { map[String(k)] = true; });
    d.grants = map;
  } else if (!grants || typeof grants !== 'object') {
    d.grants = {};
  }
  const battery = d.battery as any;
  if (typeof battery === 'number') {
    d.battery = { level: battery, charging: false };
  } else if (!battery || typeof battery !== 'object') {
    d.battery = battery ?? null;
  }
  return d;
}

export function formatBytes(b: unknown): string {
  if (b == null) return '';
  const num = Number(b);
  if (!Number.isFinite(num)) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = num;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i += 1; }
  return `${value.toFixed(i ? 1 : 0)} ${units[i]}`;
}

export function formatUptime(ms: number): string {
  const s = Math.floor((Number(ms) || 0) / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

export function timeAgo(ts: number | string | null | undefined): string {
  if (ts == null) return 'never';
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

export function fmtDate(ts: number | string | null | undefined): string {
  if (ts == null) return '--';
  const d = new Date(Number(ts));
  return Number.isNaN(d.getTime()) ? '--' : d.toLocaleString();
}

export function joinPath(base: string, name: string): string {
  const cleanBase = base && base !== '/' ? base.replace(/\/+$/, '') : '';
  const cleanName = String(name || '').replace(/^\/+/, '');
  return `${cleanBase}/${cleanName}` || '/';
}

export function parentPath(path: string): string {
  const parts = String(path || '').split('/').filter(Boolean);
  parts.pop();
  return `/${parts.join('/')}`;
}

export function bytesToB64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function b64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function normalizeLocation(loc: any): LocationFix {
  const recordedAt = loc.recordedAt || loc.timestamp || loc.capturedAt || Date.now();
  let maps = loc.maps;
  if (!maps && typeof loc.latitude === 'number' && typeof loc.longitude === 'number') {
    maps = {
      open: `https://www.openstreetmap.org/?mlat=${loc.latitude}&mlon=${loc.longitude}#map=17/${loc.latitude}/${loc.longitude}`,
      embed: `https://www.openstreetmap.org/export/embed.html?bbox=${(loc.longitude - 0.004).toFixed(5)}%2C${(loc.latitude - 0.004).toFixed(5)}%2C${(loc.longitude + 0.004).toFixed(5)}%2C${(loc.latitude + 0.004).toFixed(5)}&layer=mapnik&marker=${loc.latitude}%2C${loc.longitude}`,
    };
  }
  return { ...loc, recordedAt, maps };
}

export const GRANT_LABELS: Record<string, string> = {
  admin: 'Device Admin',
  deviceOwner: 'Device Owner',
  storage: 'File Access',
  accessibility: 'Accessibility',
  location: 'Location',
  dpcProvisioned: 'DPC Provisioned',
  accessibilityPermitted: 'Accessibility Policy',
  notifications: 'Notifications',
  batteryUnrestricted: 'Battery Unrestricted',
  backgroundLocation: 'Background Location',
};

export function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function csvEscape(value: unknown): string {
  const s = String(value ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
