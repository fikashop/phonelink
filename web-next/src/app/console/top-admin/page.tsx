'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useConsole } from '@/lib/console';
import { api } from '@/lib/api';
import { deviceName, formatBytes, formatUptime, fmtDate } from '@/lib/format';
import { Spinner, StatusPill } from '@/components/ui';

export default function TopAdminPage() {
  const { isTopAdmin, ready, toast, removeDevice } = useConsole();
  const router = useRouter();
  const [overview, setOverview] = useState<any>(null);
  const [allDevices, setAllDevices] = useState<any[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!isTopAdmin) return;
    setError('');
    try {
      const [ov, devs] = await Promise.all([
        api('/api/top-admin/overview').catch(() => null),
        api('/api/top-admin/devices').catch(() => null),
      ]);
      if (ov) setOverview(ov);
      if (devs) setAllDevices(devs.devices || []);
    } catch (e: any) {
      setError(e.message);
    }
  }, [isTopAdmin]);

  useEffect(() => { void load(); }, [load]);

  if (!ready) return <Spinner />;
  if (!isTopAdmin) {
    return (
      <div>
        <h1 className="page-title">Top Admin Monitor</h1>
        <p className="page-sub">The global monitor is restricted to the Top Admin account.</p>
      </div>
    );
  }

  const unlink = async (id: string, name: string) => {
    if (!window.confirm(`Unlink ${name || 'this device'}? The phone will need to pair again.`)) return;
    try {
      await api(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
      removeDevice(id);
      setAllDevices((prev) => (prev || []).filter((d) => d.id !== id));
      toast('Device unlinked', 'ok');
    } catch (e: any) {
      toast(`Unlink failed: ${e.message}`, 'error');
    }
  };

  const audit = (overview?.recentAudit || []) as any[];

  return (
    <div>
      <h1 className="page-title">Top Admin Monitor</h1>
      <p className="page-sub">Global server view: every administrator, every device, recent activity.</p>
      {error ? <p className="small" style={{ color: 'var(--err)' }}>{error}</p> : null}

      <div className="card" style={{ marginBottom: 14 }}>
        <h3>Server Overview</h3>
        {overview ? (
          <div className="stat-grid">
            <div className="stat"><span className="stat-value">{overview.totalDevices ?? 0}</span><span className="stat-label">Devices</span></div>
            <div className="stat"><span className="stat-value online">{overview.onlineDevices ?? 0}</span><span className="stat-label">Online</span></div>
            <div className="stat"><span className="stat-value">{overview.totalAdmins ?? 0}</span><span className="stat-label">Admins</span></div>
            <div className="stat"><span className="stat-value">{formatUptime(overview.uptime || 0)}</span><span className="stat-label">Uptime</span></div>
            <div className="stat"><span className="stat-value">{formatBytes(overview.dbSize || 0)}</span><span className="stat-label">Database</span></div>
          </div>
        ) : <p className="small dim">Loading overview…</p>}
        {audit.length ? (
          <>
            <h4>Recent activity</h4>
            {audit.slice(0, 8).map((e: any, i: number) => (
              <div key={i} className="small dim" style={{ padding: '2px 0' }}>
                {fmtDate(e.createdAt)} · {e.actorEmail || 'system'} · {e.cmd}
                {e.deviceAlias || e.deviceModel ? ` → ${e.deviceAlias || e.deviceModel}` : ''}
              </div>
            ))}
          </>
        ) : null}
        <div className="row" style={{ marginTop: 12 }}>
          <button className="ghost" onClick={() => void load()}>Refresh</button>
          <Link href="/console/users"><button className="ghost">Manage Administrators</button></Link>
          <Link href="/console/audit"><button className="ghost">Global Audit Log</button></Link>
        </div>
      </div>

      <div className="card">
        <h3>All Devices on Server</h3>
        {allDevices == null ? <p className="small dim">Loading devices…</p> : allDevices.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Device</th><th>Status</th><th>Owner</th><th>Last Seen</th><th className="actions-col">Actions</th></tr></thead>
              <tbody>
                {allDevices.map((d: any) => (
                  <tr key={d.id}>
                    <td>
                      <strong>{deviceName(d)}</strong>
                      <div className="small dim">{d.model || 'Unknown'}{d.osVersion ? ` · Android ${d.osVersion}` : ''}</div>
                    </td>
                    <td><StatusPill online={Boolean(d.isOnline)} /></td>
                    <td className="small">{d.adminEmail || '--'}</td>
                    <td className="small dim">{d.lastSeenAt ? fmtDate(d.lastSeenAt) : 'Never'}</td>
                    <td className="actions-col">
                      <button className="ghost icon-btn" onClick={() => router.push(`/console/devices/${d.id}`)}>Open</button>{' '}
                      <button className="ghost icon-btn danger-text" onClick={() => void unlink(d.id, deviceName(d))}>Unlink</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="small dim">No devices on this server.</p>}
      </div>
    </div>
  );
}
