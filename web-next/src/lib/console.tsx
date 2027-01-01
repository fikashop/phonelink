'use client';

import React, {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import { api, getToken, setToken, setUnauthorizedHandler, wsBase } from './api';
import { normalizeDevice } from './format';
import type { ConsoleUser, Device, WsMessage } from './types';

type ToastType = 'ok' | 'error' | 'info' | 'warn';
interface Toast { id: number; message: string; type: ToastType; }

interface SendCommandOpts { timeoutMs?: number; confirmPassword?: string; }

interface ConsoleContextValue {
  ready: boolean;
  user: ConsoleUser | null;
  isTopAdmin: boolean;
  devices: Device[];
  connected: boolean;
  toasts: Toast[];
  toast: (message: string, type?: ToastType) => void;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  upsertDevice: (raw: any) => Device;
  removeDevice: (id: string) => void;
  patchDevice: (id: string, patch: Partial<Device>) => void;
  sendCommand: (deviceId: string, cmd: string, args?: Record<string, any>, opts?: SendCommandOpts) => Promise<any>;
  // Streamed binary command (fs_chunk_bin): onChunk fires per 64KiB frame
  // with raw bytes (no base64); resolves {total, size} on the final frame.
  // Timeout is an idle timeout renewed on every chunk.
  sendCommandBinary: (deviceId: string, cmd: string, args?: Record<string, any>, onChunk?: (chunk: Uint8Array, meta: any) => void, opts?: SendCommandOpts) => Promise<{ total: number; size: number }>;
  runCommand: (deviceId: string, cmd: string, args?: Record<string, any>, opts?: SendCommandOpts & { successMessage?: string; silent?: boolean }) => Promise<any | null>;
  sendRaw: (msg: Record<string, any>) => boolean;
  subscribe: (fn: (msg: WsMessage) => void) => () => void;
  requestScreenFrame: (deviceId: string) => Promise<any>;
}

const ConsoleCtx = createContext<ConsoleContextValue | null>(null);

function normalizeMe(r: any): ConsoleUser {
  return {
    id: r.id,
    email: r.email,
    name: r.name,
    role: r.role,
    isTopAdmin: Boolean(r.isTopAdmin || r.role === 'top_admin'),
  };
}

export function ConsoleProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<ConsoleUser | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [connected, setConnected] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listenersRef = useRef<Set<(msg: WsMessage) => void>>(new Set());
  const pendingRef = useRef(new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout>; cmd: string }>());
  const pendingFilesRef = useRef(new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> | null; cmd: string; onChunk?: (chunk: Uint8Array, meta: any) => void; received: number; arm: () => void }>());
  const pendingFramesRef = useRef(new Map<number, (msg: any) => void>());
  const cmdSeqRef = useRef(1);
  const frameSeqRef = useRef(1);
  const toastSeqRef = useRef(1);
  const userRef = useRef<ConsoleUser | null>(null);
  userRef.current = user;

  const toast = useCallback((message: string, type: ToastType = 'info') => {
    const id = toastSeqRef.current++;
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), type === 'error' ? 6000 : 3200);
  }, []);

  const upsertDevice = useCallback((raw: any): Device => {
    const device = normalizeDevice(raw);
    setDevices((prev) => {
      const idx = prev.findIndex((d) => d.id === device.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], ...device };
        return next;
      }
      return [...prev, device];
    });
    return device;
  }, []);

  const removeDevice = useCallback((id: string) => {
    setDevices((prev) => prev.filter((d) => d.id !== id));
  }, []);

  const patchDevice = useCallback((id: string, patch: Partial<Device>) => {
    setDevices((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  }, []);

  const subscribe = useCallback((fn: (msg: WsMessage) => void) => {
    listenersRef.current.add(fn);
    return () => { listenersRef.current.delete(fn); };
  }, []);

  const sendRaw = useCallback((msg: Record<string, any>): boolean => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      const payload: Record<string, any> = { ...msg };
      if (payload.type && !payload.t) { payload.t = payload.type; delete payload.type; }
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  const sendCommand = useCallback((deviceId: string, cmd: string, args: Record<string, any> = {}, opts: SendCommandOpts = {}): Promise<any> => {
    return new Promise((resolve, reject) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        reject(new Error('Not connected to server'));
        return;
      }
      const id = cmdSeqRef.current++;
      const timeoutMs = opts.timeoutMs || 30000;
      const timer = setTimeout(() => {
        pendingRef.current.delete(id);
        reject(new Error(`${cmd} timed out`));
      }, timeoutMs);
      pendingRef.current.set(id, { resolve, reject, timer, cmd });
      sendRaw({
        t: 'cmd', id, deviceId, cmd, args,
        ...(opts.confirmPassword ? { confirmPassword: opts.confirmPassword } : {}),
      });
    });
  }, [sendRaw]);

  const sendCommandBinary = useCallback((deviceId: string, cmd: string, args: Record<string, any> = {}, onChunk?: (chunk: Uint8Array, meta: any) => void, opts: SendCommandOpts = {}): Promise<{ total: number; size: number }> => {
    return new Promise((resolve, reject) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        reject(new Error('Not connected to server'));
        return;
      }
      const id = cmdSeqRef.current++;
      const idleMs = opts.timeoutMs || 30000;
      const entry = {
        resolve, reject, cmd, onChunk, received: 0,
        timer: null as ReturnType<typeof setTimeout> | null,
        arm: () => {},
      };
      entry.arm = () => {
        if (entry.timer) clearTimeout(entry.timer);
        entry.timer = setTimeout(() => {
          pendingFilesRef.current.delete(id);
          reject(new Error(`${cmd} timed out`));
        }, idleMs);
      };
      entry.arm();
      pendingFilesRef.current.set(id, entry);
      sendRaw({ t: 'cmd', id, deviceId, cmd, args, timeoutMs: idleMs });
    });
  }, [sendRaw]);

  const runCommand = useCallback(async (
    deviceId: string, cmd: string, args: Record<string, any> = {},
    opts: SendCommandOpts & { successMessage?: string; silent?: boolean } = {},
  ): Promise<any | null> => {
    try {
      const data = await sendCommand(deviceId, cmd, args, opts);
      if (!opts.silent) toast(opts.successMessage || `${cmd}: ok`, 'ok');
      return data;
    } catch (e: any) {
      toast(`${cmd} failed: ${e?.message || e}`, 'error');
      return null;
    }
  }, [sendCommand, toast]);

  const requestScreenFrame = useCallback((deviceId: string): Promise<any> => {
    return new Promise((resolve) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        resolve({ ok: false, err: 'not connected' });
        return;
      }
      const id = frameSeqRef.current++;
      const timer = setTimeout(() => {
        pendingFramesRef.current.delete(id);
        resolve({ ok: false, err: 'screenshot timed out' });
      }, 12000);
      pendingFramesRef.current.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
      sendRaw({ t: 'screen_frame_get', id, deviceId, requestId: id });
    });
  }, [sendRaw]);

  const connectWs = useCallback(() => {
    const token = getToken();
    if (!token) return;
    if (reconnectRef.current) clearTimeout(reconnectRef.current);
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${wsBase()}/ws/admin?token=${encodeURIComponent(token)}`);
    } catch {
      reconnectRef.current = setTimeout(connectWs, 3000);
      return;
    }
    wsRef.current = ws;
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => setConnected(true);
    ws.onclose = () => {
      setConnected(false);
      if (getToken()) reconnectRef.current = setTimeout(connectWs, 3000);
    };
    ws.onerror = () => setConnected(false);
    ws.onmessage = (e) => {
      let msg: any;
      if (e.data instanceof ArrayBuffer) {
        const buf = new Uint8Array(e.data);
        // Binary file-stream chunk (kind=4): [kind u8][headerLen u16be]
        // [header JSON][raw bytes]. Route to the pending streaming command.
        if (buf.length >= 3 && buf[0] === 4) {
          try {
            const headerLen = (buf[1] << 8) | buf[2];
            if (3 + headerLen <= buf.length) {
              const header = JSON.parse(new TextDecoder().decode(buf.subarray(3, 3 + headerLen)));
              const entry = pendingFilesRef.current.get(header.id);
              if (entry) {
                entry.arm();
                const payload = buf.slice(3 + headerLen);
                entry.received += payload.byteLength;
                try { entry.onChunk?.(payload, header); } catch { /* ignore sink errors */ }
                if (header.final) {
                  pendingFilesRef.current.delete(header.id);
                  if (entry.timer) clearTimeout(entry.timer);
                  entry.resolve({ total: Number(header.total) || entry.received, size: entry.received });
                }
              }
            }
          } catch { /* malformed frame: drop */ }
          return;
        }
        msg = { t: '__binary', buf };
      } else {
        try { msg = JSON.parse(e.data); } catch { return; }
      }
      for (const fn of listenersRef.current) {
        try { fn(msg); } catch { /* ignore listener errors */ }
      }
      switch (msg.t || msg.type) {
        case 'devices_snapshot':
          setDevices((msg.devices || []).map(normalizeDevice));
          break;
        case 'device_state':
          if (msg.device) upsertDevice({ ...msg.device, isOnline: msg.online ?? msg.device.isOnline });
          break;
        case 'device_paired':
          if (msg.device) upsertDevice(msg.device);
          break;
        case 'device_status':
          setDevices((prev) => prev.map((d) => {
            if (d.id !== msg.deviceId) return d;
            return {
              ...d,
              ...(msg.battery ? { battery: { ...(typeof d.battery === 'object' && d.battery ? d.battery : {}), ...msg.battery } } : {}),
              ...(msg.grants ? { grants: msg.grants } : {}),
              ...(msg.network ? { network: msg.network } : {}),
              ...(msg.ip ? { ip: msg.ip } : {}),
            };
          }));
          break;
        case 'res': {
          const entry = pendingRef.current.get(msg.id);
          if (entry) {
            pendingRef.current.delete(msg.id);
            clearTimeout(entry.timer);
            if (msg.ok) entry.resolve(msg.data || {});
            else entry.reject(new Error(msg.err || 'command failed'));
          } else if (pendingFilesRef.current.has(msg.id)) {
            // Streamed command ended with a JSON result instead of binary
            // frames (e.g. device-side error before/at start of stream).
            const fileEntry = pendingFilesRef.current.get(msg.id)!;
            pendingFilesRef.current.delete(msg.id);
            if (fileEntry.timer) clearTimeout(fileEntry.timer);
            if (msg.ok) fileEntry.resolve(msg.data || { total: 0, size: 0 });
            else fileEntry.reject(new Error(msg.err || 'command failed'));
          } else if (!msg.ok) {
            toast(`${msg.cmd || 'command'} failed: ${msg.err || 'unknown error'}`, 'error');
          }
          break;
        }
        case 'screen_frame_get': {
          const resolver = pendingFramesRef.current.get(msg.id);
          if (resolver) { pendingFramesRef.current.delete(msg.id); resolver(msg); }
          break;
        }
        default:
          break;
      }
    };
  }, [upsertDevice, toast]);

  const loadDevicesRest = useCallback(async () => {
    try {
      const res: any = await api('/api/devices');
      const list = (res.devices || []).map(normalizeDevice);
      if (list.length) {
        setDevices((prev) => {
          const merged = [...prev];
          for (const d of list) {
            const idx = merged.findIndex((x) => x.id === d.id);
            if (idx >= 0) merged[idx] = { ...merged[idx], ...d };
            else merged.push(d);
          }
          return merged;
        });
      }
    } catch {
      // WebSocket snapshot is the primary source.
    }
  }, []);

  const logout = useCallback(() => {
    setToken('');
    setUser(null);
    setDevices([]);
    setConnected(false);
    if (reconnectRef.current) clearTimeout(reconnectRef.current);
    try { wsRef.current?.close(); } catch { /* ignore */ }
    wsRef.current = null;
    pendingRef.current.forEach((entry) => {
      clearTimeout(entry.timer);
      entry.reject(new Error('Signed out'));
    });
    pendingRef.current.clear();
    pendingFilesRef.current.forEach((entry) => {
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(new Error('Signed out'));
    });
    pendingFilesRef.current.clear();
    pendingFramesRef.current.clear();
  }, []);

  const login = useCallback(async (email: string, password: string): Promise<void> => {
    const res: any = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setToken(res.token);
    const me = normalizeMe({ ...res.user, isTopAdmin: res.isTopAdmin });
    setUser(me);
    await loadDevicesRest();
    connectWs();
  }, [connectWs, loadDevicesRest]);

  // Bootstrap: restore session from stored token.
  useEffect(() => {
    setUnauthorizedHandler(() => logout());
    let cancelled = false;
    (async () => {
      const token = getToken();
      if (token) {
        try {
          const r: any = await api('/api/auth/me');
          if (!cancelled) {
            setUser(normalizeMe(r));
            await loadDevicesRest();
            connectWs();
          }
        } catch {
          if (!cancelled) logout();
        }
      }
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
      setUnauthorizedHandler(null);
      if (reconnectRef.current) clearTimeout(reconnectRef.current);
      try { wsRef.current?.close(); } catch { /* ignore */ }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const value = useMemo<ConsoleContextValue>(() => ({
    ready,
    user,
    isTopAdmin: Boolean(user?.isTopAdmin),
    devices,
    connected,
    toasts,
    toast,
    login,
    logout,
    upsertDevice,
    removeDevice,
    patchDevice,
    sendCommand,
    sendCommandBinary,
    runCommand,
    sendRaw,
    subscribe,
    requestScreenFrame,
  }), [ready, user, devices, connected, toasts, toast, login, logout, upsertDevice, removeDevice, patchDevice, sendCommand, sendCommandBinary, runCommand, sendRaw, subscribe, requestScreenFrame]);

  return (
    <ConsoleCtx.Provider value={value}>
      {children}
      <div className="toast-container" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.type}`}>{t.message}</div>
        ))}
      </div>
    </ConsoleCtx.Provider>
  );
}

export function useConsole(): ConsoleContextValue {
  const ctx = useContext(ConsoleCtx);
  if (!ctx) throw new Error('useConsole must be used inside ConsoleProvider');
  return ctx;
}

export function useDevice(id: string): Device | null {
  const { devices } = useConsole();
  return useMemo(() => devices.find((d) => d.id === id) || null, [devices, id]);
}
