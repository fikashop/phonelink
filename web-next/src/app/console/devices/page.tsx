'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BatteryCharging } from 'lucide-react';
import { useConsole } from '@/lib/console';
import { deviceName, timeAgo } from '@/lib/format';
import { EmptyState, StatusPill } from '@/components/ui';

type GroupKey = 'all' | 'online' | 'offline' | 'noncompliant' | string;

function isNonCompliant(d: any): boolean {
  const g = d.grants || {};
  return ('deviceOwner' in g && !g.deviceOwner) || ('admin' in g && !g.admin);
}

export default function DevicesPage() {
  const { devices, isTopAdmin } = useConsole();
  const router = useRouter();
  const [group, setGroup] = useState<GroupKey>('all');
  const [query, setQuery] = useState('');

  useEffect(() => {
    try {
      const q = window.localStorage.getItem('phonelink_device_query');
      if (q) { setQuery(q); window.localStorage.removeItem('phonelink_device_query'); }
    } catch { /* ignore */ }
  }, []);

  const groups = useMemo(() => {
    const list: { key: GroupKey; label: string; count: number }[] = [
      { key: 'all', label: 'All Devices', count: devices.length },
      { key: 'online', label: 'Online', count: devices.filter((d) => d.isOnline).length },
      { key: 'offline', label: 'Offline', count: devices.filter((d) => !d.isOnline).length },
      { key: 'noncompliant', label: 'Non-Compliant', count: devices.filter(isNonCompliant).length },
    ];
    const models = new Map<string, number>();
    const owners = new Map<string, number>();
    for (const d of devices) {
      const m = [d.brand, d.model].filter(Boolean).join(' ') || 'Unknown model';
      models.set(m, (models.get(m) || 0) + 1);
      if (isTopAdmin && d.adminEmail) owners.set(d.adminEmail, (owners.get(d.adminEmail) || 0) + 1);
    }
    for (const [m, c] of [...models.entries()].sort((a, b) => b[1] - a[1])) {
      list.push({ key: `model:${m}`, label: m, count: c });
    }
    for (const [o, c] of [...owners.entries()].sort((a, b) => b[1] - a[1])) {
      list.push({ key: `owner:${o}`, label: o, count: c });
    }
    return list;
  }, [devices, isTopAdmin]);

  const filtered = useMemo(() => {
    let list = devices;
    if (group === 'online') list = list.filter((d) => d.isOnline);
    else if (group === 'offline') list = list.filter((d) => !d.isOnline);
    else if (group === 'noncompliant') list = list.filter(isNonCompliant);
    else if (group.startsWith('model:')) list = list.filter((d) => ([d.brand, d.model].filter(Boolean).join(' ') || 'Unknown model') === group.slice(6));
    else if (group.startsWith('owner:')) list = list.filter((d) => d.adminEmail === group.slice(6));
    const q = query.trim().toLowerCase();
    if (q) {
      list = list.filter((d) => [deviceName(d), d.model, d.brand, d.id, d.adminEmail, d.ip]
        .filter(Boolean).join(' ').toLowerCase().includes(q));
    }
    return list;
  }, [devices, group, query]);

  return (
    <div>
      <h1 className="page-title">Devices</h1>
      <p className="page-sub">Your managed fleet. Administrators only see devices they own; Top Admins see all, grouped by owner.</p>

      <div className="devices-layout">
        <div className="group-tree">
          <h4>Groups</h4>
          {groups.map((g) => (
            <button
              key={g.key}
              className={`group-item${group === g.key ? ' active' : ''}`}
              onClick={() => setGroup(g.key)}
            >
              <span>{g.label}</span><span className="cnt">{g.count}</span>
            </button>
          ))}
        </div>

        <div>
          <div className="toolbar">
            <input
              type="search"
              placeholder="Filter by name, model, IP, owner…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Filter devices"
            />
            <span className="spacer" />
            <span className="small dim">{filtered.length} device(s)</span>
            <Link href="/console/enroll"><button className="primary">+ Link Phone</button></Link>
          </div>

          {filtered.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Device</th><th>Status</th><th>Battery</th><th>Network / IP</th><th>Last Seen</th>
                    {isTopAdmin ? <th>Owner</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((d) => {
                    const battery = typeof d.battery?.level === 'number'
                      ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>{d.battery.level}%{d.battery.charging ? <BatteryCharging size={14} aria-hidden /> : null}</span>
                      : '--';
                    const net = d.network?.type || (d.network?.online ? 'online' : '--');
                    return (
                      <tr key={d.id} className="clickable" onClick={() => router.push(`/console/devices/${d.id}`)}>
                        <td>
                          <strong>{deviceName(d)}</strong>
                          <div className="small dim">{[d.brand, d.model].filter(Boolean).join(' ') || 'Unknown model'}{d.osVersion ? ` · Android ${d.osVersion}` : ''}</div>
                        </td>
                        <td><StatusPill online={d.isOnline} /></td>
                        <td>{battery}</td>
                        <td className="small">{net}{d.ip ? <div className="dim">{String(d.ip)}</div> : null}</td>
                        <td className="small dim">{d.lastSeenAt ? timeAgo(d.lastSeenAt as any) : 'Never'}</td>
                        {isTopAdmin ? <td className="small">{d.adminEmail || '--'}</td> : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState>
              No devices match. <Link href="/console/enroll">Link a phone</Link> to get started.
            </EmptyState>
          )}
        </div>
      </div>
    </div>
  );
}
