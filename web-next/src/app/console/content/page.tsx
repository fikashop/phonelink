'use client';

import React from 'react';
import Link from 'next/link';
import { useConsole } from '@/lib/console';
import { deviceName } from '@/lib/format';
import { EmptyState } from '@/components/ui';

export default function ContentPage() {
  const { devices } = useConsole();

  return (
    <div>
      <h1 className="page-title">Content &amp; Files</h1>
      <p className="page-sub">
        Browse, upload, download, rename and delete files on each managed phone.
        A shared content library (push the same file to many devices) is a Phase 2 backend item;
        per-device file management is available now.
      </p>

      {devices.length ? (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Device</th><th>Status</th><th className="actions-col">File Explorer</th></tr></thead>
            <tbody>
              {devices.map((d) => (
                <tr key={d.id}>
                  <td><strong>{deviceName(d)}</strong><div className="small dim">{[d.brand, d.model].filter(Boolean).join(' ')}</div></td>
                  <td className={d.isOnline ? 'online' : 'offline'}>{d.isOnline ? 'Online' : 'Offline'}</td>
                  <td className="actions-col">
                    <Link href={`/console/devices/${d.id}/files`}><button className="ghost icon-btn">Open Files</button></Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState>No devices linked yet. <Link href="/console/enroll">Link a phone</Link> to manage its files.</EmptyState>
      )}
    </div>
  );
}
