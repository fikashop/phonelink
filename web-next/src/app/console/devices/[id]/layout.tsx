'use client';

import React, { use } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useConsole, useDevice } from '@/lib/console';
import { deviceName, timeAgo } from '@/lib/format';
import { Spinner } from '@/components/ui';

export default function DeviceLayout({
  children, params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const pathname = usePathname();
  const { ready } = useConsole();
  const device = useDevice(id);

  if (!ready) return <Spinner label="Loading device…" />;
  if (!device) {
    return (
      <div>
        <h1 className="page-title">Device not found</h1>
        <p className="page-sub">This device is not in your fleet (it may have been unlinked).</p>
        <Link href="/console/devices"><button>← All Devices</button></Link>
      </div>
    );
  }

  const tabs = [
    { href: `/console/devices/${id}`, label: 'Overview' },
    { href: `/console/devices/${id}/security`, label: 'Security & Policies' },
    { href: `/console/devices/${id}/files`, label: 'Files' },
    { href: `/console/devices/${id}/location`, label: 'Location' },
    { href: `/console/devices/${id}/mirror`, label: 'Screen Mirror' },
    { href: `/console/devices/${id}/activity`, label: 'Activity' },
  ];

  const battery = typeof device.battery?.level === 'number'
    ? `${device.battery.level}%${device.battery.charging ? ' ⚡' : ''}`
    : 'battery --';
  const net = device.network?.type || (device.network?.online ? 'online' : '--');

  return (
    <div>
      <div className="device-head">
        <span className={`dot ${device.isOnline ? 'online' : 'offline'}`} />
        <h1 className="page-title" style={{ margin: 0 }}>{deviceName(device)}</h1>
        <span className="dim small">
          {[device.brand, device.model, device.osVersion ? `Android ${device.osVersion}` : null].filter(Boolean).join(' · ')}
        </span>
        <span className="spacer" />
        <div className="dsb-stats" style={{ display: 'flex', gap: 16, color: 'var(--dim)', fontSize: 12.5, flexWrap: 'wrap' }}>
          <span title="Battery">{battery}</span>
          <span title="Network">net {net}</span>
          <span title="IP address">ip {device.ip || '--'}</span>
          <span title="Last seen">{device.lastSeenAt ? `seen ${timeAgo(device.lastSeenAt as any)}` : 'never seen'}</span>
        </div>
      </div>

      <nav className="subnav">
        {tabs.map((t) => (
          <Link key={t.href} href={t.href} className={pathname === t.href ? 'active' : ''}>{t.label}</Link>
        ))}
      </nav>

      {children}
    </div>
  );
}
