'use client';

import React, { useState } from 'react';
import { useConsole } from '@/lib/console';
import { deviceName } from '@/lib/format';
import LocationPanel from '@/components/LocationPanel';
import { EmptyState } from '@/components/ui';

export default function FleetLocationPage() {
  const { devices } = useConsole();
  const online = devices.filter((d) => d.isOnline);
  const [deviceId, setDeviceId] = useState('');

  const effectiveId = deviceId || online[0]?.id || devices[0]?.id || '';

  return (
    <div>
      <h1 className="page-title">Location Intelligence</h1>
      <p className="page-sub">Current fix, history and map per device. Geofence alerting is a Phase 3 backend item.</p>

      {devices.length ? (
        <>
          <div className="toolbar">
            <label className="small dim" htmlFor="fleet-location-device">Device</label>
            <select
              id="fleet-location-device"
              style={{ width: 'auto', minWidth: 260 }}
              value={effectiveId}
              onChange={(e) => setDeviceId(e.target.value)}
            >
              {devices.map((d) => (
                <option key={d.id} value={d.id}>{deviceName(d)}{d.isOnline ? ' · online' : ' · offline'}</option>
              ))}
            </select>
          </div>
          {effectiveId ? <LocationPanel key={effectiveId} deviceId={effectiveId} /> : null}
        </>
      ) : (
        <EmptyState>No devices linked yet.</EmptyState>
      )}
    </div>
  );
}
