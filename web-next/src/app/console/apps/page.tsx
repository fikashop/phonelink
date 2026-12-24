'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useConsole } from '@/lib/console';
import { api, apiOrigin } from '@/lib/api';
import { deviceName } from '@/lib/format';

export default function AppsPage() {
  const { devices } = useConsole();
  const [info, setInfo] = useState<any>(null);

  useEffect(() => {
    api('/api/info').then(setInfo).catch(() => {});
  }, []);

  return (
    <div>
      <h1 className="page-title">Apps &amp; Packages</h1>
      <p className="page-sub">Client application distribution for your fleet.</p>

      <div className="cards">
        <div className="card">
          <h3>PhoneLink Client APK</h3>
          <dl className="kv">
            <dt>Server</dt><dd>{apiOrigin()}</dd>
            <dt>Dashboard URL</dt><dd>{info?.dashboard || '--'}</dd>
            <dt>Relay version</dt><dd>{info?.version ?? '--'}</dd>
          </dl>
          <p className="small dim" style={{ marginTop: 12 }}>
            The standalone APK download endpoint (`/download/phonelink.apk`) is currently disabled
            on the backend together with Device Owner QR provisioning. Install the client from a
            locally built release APK (<code>mobile/android/app/build/outputs/apk/release/app-release.apk</code>)
            until the download route is re-enabled in Phase 2.
          </p>
        </div>

        <div className="card">
          <h3>Fleet Client Versions</h3>
          {devices.length ? (
            <table>
              <thead><tr><th>Device</th><th>Client Version</th><th>Status</th></tr></thead>
              <tbody>
                {devices.map((d) => (
                  <tr key={d.id}>
                    <td><Link href={`/console/devices/${d.id}`}>{deviceName(d)}</Link></td>
                    <td>{(d as any).appVersion || '--'}</td>
                    <td className={d.isOnline ? 'online' : 'offline'}>{d.isOnline ? 'Online' : 'Offline'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="small dim">No devices yet.</p>
          )}
          <p className="small dim" style={{ marginTop: 10 }}>
            Installed-app inventory and required/blocked app policies need a new client command
            (Phase 2 backend + client work) and are intentionally not faked here.
          </p>
        </div>
      </div>
    </div>
  );
}
