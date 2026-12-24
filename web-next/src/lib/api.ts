// API origin resolution:
// - NEXT_PUBLIC_API_BASE overrides everything (build-time) for split-origin
//   deployments where the browser can reach the backend directly.
// - By default requests stay relative (same-origin): behind the backend
//   relay in the production takeover mode, behind nginx/Caddy, and against
//   this console's own Next server in dev/Preview, where next.config.ts
//   rewrites proxy /api/* and /ws/* to the backend port (BACKEND_PORT,
//   default 7842 standalone). No backend port is hardcoded here, so any
//   allocated console port works unchanged.
export function apiBase(): string {
  if (typeof window === 'undefined') return '';
  const fromEnv = process.env.NEXT_PUBLIC_API_BASE;
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  return '';
}

export function apiOrigin(): string {
  if (typeof window === 'undefined') return '';
  return apiBase() || window.location.origin;
}

export function wsBase(): string {
  if (typeof window === 'undefined') return 'ws://127.0.0.1:7842';
  const fromEnv = process.env.NEXT_PUBLIC_API_BASE;
  if (fromEnv) {
    return fromEnv.replace(/\/+$/, '').replace(/^http/, 'ws');
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}`;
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
