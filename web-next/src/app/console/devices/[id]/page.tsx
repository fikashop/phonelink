'use client';

import React, { use } from 'react';
import { useRouter } from 'next/navigation';
import { Check, X } from 'lucide-react';
import { useConsole, useDevice } from '@/lib/console';
import { api } from '@/lib/api';
import { deviceName, fmtDate, GRANT_LABELS } from '@/lib/format';

export default function DeviceOverviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const device = useDevice(id);
  const { runCommand, patchDevice, removeDevice, toast, isTopAdmin } = useConsole();

  if (!device) return null;

  const rename = async () => {
    const next = window.prompt('Device display name:', (device.alias as string) || (device.name as string) || '');
    if (next === null) return;
    const alias = next.trim();
    if (!alias) { toast('Name cannot be empty', 'error'); return; }
    try {
      const res: any = await api(`/api/devices/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ alias }),
      });
      if (res.device) patchDevice(id, res.device);
      toast('Device renamed', 'ok');
    } catch (e: any) {
      toast(`Rename failed: ${e.message}`, 'error');
    }
  };

  const unlink = async () => {
    if (!window.confirm(`Unlink ${deviceName(device)}? The phone will need to pair again.`)) return;
    try {
      await api(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
      removeDevice(id);
      toast('Device unlinked', 'ok');
      router.push('/console/devices');
    } catch (e: any) {
      toast(`Unlink failed: ${e.message}`, 'error');
    }
  };

  const refreshBattery = async () => {
    const data = await runCommand(id, 'battery', {}, { successMessage: 'Battery refreshed' });
    if (data) patchDevice(id, { battery: data });
  };

  const refreshGrants = async () => {
    const data = await runCommand(id, 'admin_status', {}, { successMessage: 'Status refreshed' });
    if (data) patchDevice(id, { grants: data });
  };

  const sendToast = async () => {
    const message = window.prompt('Toast message to show on the phone:');
    if (message) await runCommand(id, 'toast', { message });
  };

  const openUrl = async () => {
    const url = window.prompt('URL to open on the phone:', 'https://');
    if (url) await runCommand(id, 'open_url', { url });
  };

  const grants = (device.grants || {}) as Record<string, unknown>;
  const grantKeys = Object.keys(GRANT_LABELS).filter((k) => k in grants);
  const extraGrantKeys = Object.keys(grants).filter((k) => !(k in GRANT_LABELS));
  const batteryLevel = typeof device.battery?.level === 'number' ? device.battery.level : null;

  return (
    <div className="cards">
      <div className="card">
        <h3>Device Info</h3>
        <dl className="kv">
          <dt>Name</dt><dd>{deviceName(device)}</dd>
          <dt>Model</dt><dd>{[device.brand, device.model].filter(Boolean).join(' ') || '--'}</dd>
          <dt>Android</dt><dd>{device.osVersion || '--'} <span className="dim">(SDK {device.sdk ?? '--'})</span></dd>
          <dt>Status</dt><dd className={device.isOnline ? 'online' : 'offline'}>{device.isOnline ? 'Online' : 'Offline'}</dd>
          <dt>IP</dt><dd>{device.ip || '--'}</dd>
          <dt>Last seen</dt><dd>{device.lastSeenAt ? fmtDate(device.lastSeenAt as any) : 'Never'}</dd>
          <dt>Paired</dt><dd>{device.pairedAt ? fmtDate(device.pairedAt as any) : '--'}</dd>
          <dt>Client Version</dt><dd>{(device as any).appVersion || '--'}</dd>
          {isTopAdmin && device.adminEmail ? <><dt>Owner</dt><dd>{device.adminEmail}</dd></> : null}
        </dl>
        <div className="row" style={{ marginTop: 14 }}>
          <button className="ghost" onClick={rename}>Rename</button>
          <button className="ghost danger-text" onClick={unlink}>Unlink</button>
        </div>
      </div>

      <div className="card">
        <h3>Battery</h3>
        <div className="battery-row">
          <div className="battery-track">
            <div
              className={`battery-fill${batteryLevel == null ? '' : batteryLevel <= 20 ? ' low' : batteryLevel <= 50 ? ' mid' : ' high'}`}
              style={{ width: `${batteryLevel ?? 0}%` }}
            />
          </div>
          <span className="small">
            {batteryLevel == null ? '--' : `${batteryLevel}%${device.battery?.charging ? ' · charging' : ''}${device.battery?.lowPower ? ' · power saving' : ''}`}
          </span>
        </div>
        <button className="ghost" onClick={refreshBattery}>Refresh</button>
      </div>

      <div className="card">
        <h3>Grants &amp; Permissions</h3>
        {grantKeys.length || extraGrantKeys.length ? (
          <div className="grant-grid">
            {[...grantKeys, ...extraGrantKeys].map((k) => {
              const ok = Boolean(grants[k]);
              return (
                <span key={k} className={`grant-badge ${ok ? 'grant-ok' : 'grant-no'}`}>
                  {ok
                    ? <Check size={12} aria-hidden style={{ verticalAlign: '-2px', marginRight: 2 }} />
                    : <X size={12} aria-hidden style={{ verticalAlign: '-2px', marginRight: 2 }} />} {GRANT_LABELS[k] || k}
                </span>
              );
            })}
          </div>
        ) : (
          <p className="small dim">No grant information reported yet.</p>
        )}
        <button className="ghost" onClick={refreshGrants}>Refresh Status</button>
      </div>

      <div className="card">
        <h3>Quick Actions</h3>
        <div className="row">
          <button className="danger-btn" onClick={() => void runCommand(id, 'lock')}>Lock Screen</button>
          <button className="ghost" onClick={() => void runCommand(id, 'wake')}>Wake</button>
          <button className="ghost" onClick={() => void runCommand(id, 'ring')}>Ring</button>
          <button className="ghost" onClick={() => void runCommand(id, 'ring_stop')}>Stop Ring</button>
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <button className="ghost" onClick={sendToast}>Send Toast…</button>
          <button className="ghost" onClick={openUrl}>Open URL…</button>
        </div>
        <p className="small dim" style={{ marginTop: 12 }}>More controls: Security &amp; Policies tab (PIN, freeze, power, wipe) and Screen Mirror tab (remote control).</p>
      </div>
    </div>
  );
}
