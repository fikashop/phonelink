// API origin resolution:
// - NEXT_PUBLIC_API_BASE overrides everything (build-time).
// - When this console is served directly by its own Next dev server
//   (3000/3001/3100/4173/5173), the PhoneLink backend is assumed on the
//   same hostname port 7842 (the LAN-PC hosting model), so a changed PC IP
//   never breaks the console.
// - Otherwise (same-origin behind the backend relay or the production
//   nginx :8443/:443 terminator) requests stay relative.
const CONSOLE_DEV_PORTS = new Set(['3000', '3001', '3100', '4173', '5173']);
function isConsoleDevPort(port: string): boolean {
  return CONSOLE_DEV_PORTS.has(port);
}

export function apiBase(): string {
  if (typeof window === 'undefined') return '';
  const fromEnv = process.env.NEXT_PUBLIC_API_BASE;
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  const { protocol, hostname, port } = window.location;
  if (isConsoleDevPort(port)) return `${protocol}//${hostname}:7842`;
  return '';
}

export function apiOrigin(): string {
  if (typeof window === 'undefined') return '';
  return apiBase() || window.location.origin;
}

export function wsBase(): string {
  if (typeof window === 'undefined') return 'ws://127.0.0.1:7842';
  const { protocol, hostname, port, host } = window.location;
  const proto = protocol === 'https:' ? 'wss:' : 'ws:';
  if (isConsoleDevPort(port)) return `${proto}//${hostname}:7842`;
  return `${proto}//${host}`;
}

const TOKEN_KEY = 'phonelink_token';
export function getToken(): string {
  if (typeof window === 'undefined') return '';
  return window.localStorage.getItem(TOKEN_KEY) || '';
}
export function setToken(token: string) {
  if (typeof window === 'undefined') return;
  if (token) window.localStorage.setItem(TOKEN_KEY, token);
  else window.localStorage.removeItem(TOKEN_KEY);
}

let unauthorizedHandler: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null) {
  unauthorizedHandler = fn;
}

export async function api<T = any>(path: string, opts: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((opts.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${apiBase()}${path}`, { ...opts, headers });
  const data = await res.json().catch(() => ({} as any));
  if (res.status === 401) {
    if (token) {
      unauthorizedHandler?.();
      throw new Error('Session expired');
    }
    throw new Error((data as any).error || (data as any).message || 'invalid email or password');
  }
  if (!res.ok) {
    throw new Error((data as any).error || (data as any).message || `HTTP ${res.status}`);
  }
  return data as T;
}
