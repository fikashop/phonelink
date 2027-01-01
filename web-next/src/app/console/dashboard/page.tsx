'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { useConsole } from '@/lib/console';
import { api } from '@/lib/api';
import { deviceName, fmtDate, timeAgo } from '@/lib/format';

function grantOk(d: any, key: string): boolean | null {
  const g = d?.grants || {};
  return key in g ? Boolean(g[key]) : null;
}

export default function DashboardPage() {
  const { devices, isTopAdmin } = useConsole();
  const [overview, setOverview] = useState<any>(null);

  useEffect(() => {
    if (!isTopAdmin) return;
    api('/api/top-admin/overview').then(setOverview).catch(() => {});
  }, [isTopAdmin]);

  const stats = useMemo(() => {
    const total = devices.length;
    const online = devices.filter((d) => d.isOnline).length;
    const noOwner = devices.filter((d) => grantOk(d, 'deviceOwner') === false).length;
    const noAccessibility = devices.filter((d) => grantOk(d, 'accessibility') === false).length;
    const lowBattery = devices.filter((d) => typeof d.battery?.level === 'number' && d.battery.level <= 20).length;
    const stale = devices.filter((d) => {
      if (!d.lastSeenAt) return true;
      return Date.now() - Number(d.lastSeenAt) > 7 * 24 * 3600 * 1000;
    }).length;
    const byModel = new Map<string, number>();
    for (const d of devices) {
      const key = [d.brand, d.model].filter(Boolean).join(' ') || 'Unknown';
      byModel.set(key, (byModel.get(key) || 0) + 1);
    }
    const recent = [...devices]
      .sort((a, b) => Number(b.pairedAt || 0) - Number(a.pairedAt || 0))
      .slice(0, 5);
    return { total, online, offline: total - online, noOwner, noAccessibility, lowBattery, stale, byModel, recent };
  }, [devices]);

  const audit = (overview?.recentAudit || []) as any[];

  return (
    <div>
      <h1 className="page-title">Command Center</h1>
      <p className="page-sub">Fleet security posture at a glance. Every widget drills into Devices or Policies.</p>

      <div className="stat-grid" style={{ marginBottom: 16 }}>
        <Link className="stat" href="/console/devices"><span className="stat-value">{stats.total}</span><span className="stat-label">Devices</span></Link>
        <Link className="stat" href="/console/devices"><span className="stat-value online">{stats.online}</span><span className="stat-label">Online</span></Link>
        <Link className="stat" href="/console/devices"><span className="stat-value">{stats.offline}</span><span className="stat-label">Offline</span></Link>
        <Link className="stat" href="/console/policies"><span className="stat-value">{stats.noOwner}</span><span className="stat-label">No Device Owner</span></Link>
        <Link className="stat" href="/console/policies"><span className="stat-value">{stats.noAccessibility}</span><span className="stat-label">Accessibility Off</span></Link>
        <Link className="stat" href="/console/devices"><span className="stat-value">{stats.lowBattery}</span><span className="stat-label">Battery ≤ 20%</span></Link>
        <Link className="stat" href="/console/devices"><span className="stat-value">{stats.stale}</span><span className="stat-label">Not Seen 7d+</span></Link>
        {isTopAdmin && overview ? (
          <>
            <div className="stat"><span className="stat-value">{overview.totalAdmins ?? '--'}</span><span className="stat-label">Administrators (global)</span></div>
            <div className="stat"><span className="stat-value">{overview.totalDevices ?? '--'}</span><span className="stat-label">Devices (global)</span></div>
          </>
        ) : null}
      </div>

      <div className="cards">
        <div className="card">
          <h3>Platform / Model Split</h3>
          {stats.byModel.size ? (
            <div className="table-wrap">
            <table>
              <thead><tr><th>Model</th><th>Devices</th></tr></thead>
              <tbody>
                {[...stats.byModel.entries()].sort((a, b) => b[1] - a[1]).map(([model, count]) => (
                  <tr key={model}><td>{model}</td><td>{count}</td></tr>
                ))}
              </tbody>
            </table>
            </div>
          ) : <p className="small dim">No devices linked yet.</p>}
        </div>

        <div className="card">
          <h3>Recently Paired</h3>
          {stats.recent.length ? stats.recent.map((d) => (
            <div key={d.id} className="row" style={{ justifyContent: 'space-between', padding: '5px 0' }}>
              <Link href={`/console/devices/${d.id}`}>{deviceName(d)}</Link>
              <span className="small dim">{d.pairedAt ? timeAgo(d.pairedAt as any) : '--'}</span>
            </div>
          )) : <p className="small dim">None yet — see Enrollment.</p>}
          <div style={{ marginTop: 12 }}>
            <Link href="/console/enroll"><button className="primary">Link a Phone</button></Link>
          </div>
        </div>

        <div className="card">
          <h3>Security Attention</h3>
          <div className="row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
            <Link href="/console/policies"><ShieldCheck size={14} aria-hidden style={{ verticalAlign: '-2px', marginRight: 5 }} />Review compliance rules →</Link>
            <span className="small dim">{stats.noOwner} device(s) without Device Owner · {stats.noAccessibility} without Accessibility service</span>
            <span className="small dim">{stats.lowBattery} device(s) at ≤20% battery · {stats.stale} not seen in 7+ days</span>
          </div>
          {isTopAdmin && (
            <>
              <h4>Recent global activity</h4>
              {audit.length ? audit.slice(0, 8).map((e: any, i: number) => (
                <div key={i} className="small dim" style={{ padding: '2px 0' }}>
                  {fmtDate(e.createdAt)} · {e.actorEmail || 'system'} · {e.cmd}
                  {e.deviceAlias || e.deviceModel ? ` → ${e.deviceAlias || e.deviceModel}` : ''}
                </div>
              )) : <p className="small dim">No recent activity.</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
