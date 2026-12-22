'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useConsole } from '@/lib/console';
import { api } from '@/lib/api';
import { fmtDate, normalizeLocation } from '@/lib/format';
import type { LocationFix } from '@/lib/types';

export default function LocationPanel({ deviceId }: { deviceId: string }) {
  const { runCommand, toast, subscribe } = useConsole();
  const [locations, setLocations] = useState<LocationFix[]>([]);
  const [selected, setSelected] = useState<LocationFix | null>(null);
  const [busy, setBusy] = useState(false);

  const loadLocations = useCallback(async () => {
    try {
      const res: any = await api(`/api/devices/${encodeURIComponent(deviceId)}/locations?limit=20`);
      const list = (res.locations || []).map(normalizeLocation);
      setLocations(list);
      if (list.length) setSelected((prev) => prev || list[0]);
    } catch (e: any) {
      toast(`Locations failed: ${e.message}`, 'error');
    }
  }, [deviceId, toast]);

  useEffect(() => { void loadLocations(); }, [loadLocations]);

  useEffect(() => {
    const off = subscribe((msg) => {
      if (msg.t === 'device_location' && msg.deviceId === deviceId && msg.location) {
        const normalized = normalizeLocation(msg.location);
        setLocations((prev) => [normalized, ...prev].slice(0, 20));
        setSelected((prev) => prev || normalized);
      }
    });
    return off;
  }, [deviceId, subscribe]);

  const trackCurrent = async () => {
    setBusy(true);
    try {
      const data = await runCommand(deviceId, 'locate', { mode: 'current' }, { silent: true });
      if (!data) return;
      if (typeof data.latitude === 'number' && typeof data.longitude === 'number') {
        const loc = normalizeLocation({ ...data, source: data.source || 'live', recordedAt: data.capturedAt || Date.now() });
        setLocations((prev) => [loc, ...prev].slice(0, 20));
        setSelected(loc);
        toast('Location updated', 'ok');
      } else {
        toast('No location fix returned', 'warn');
      }
      void loadLocations();
    } finally {
      setBusy(false);
    }
  };

  const enableLocation = async () => {
    setBusy(true);
    try {
      const data = await runCommand(deviceId, 'locate_on', { lock: true }, { silent: true });
      if (!data) return;
      if (data.result === 'applied' || data.enabled === true) {
        toast(`Location turned on (${data.method || 'device policy'})`, 'ok');
      } else {
        toast(`Could not turn on location: ${data.reason || data.error || 'unknown error'}`, 'warn');
      }
      const loc = data.location;
      if (loc && typeof loc.latitude === 'number' && typeof loc.longitude === 'number') {
        const normalized = normalizeLocation({ ...loc, source: loc.source || 'live', recordedAt: loc.capturedAt || Date.now() });
        setLocations((prev) => [normalized, ...prev].slice(0, 20));
        setSelected(normalized);
      }
      void loadLocations();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="toolbar">
        <button className="primary" disabled={busy} onClick={trackCurrent}>Track Current Location</button>
        <button className="primary" disabled={busy} onClick={enableLocation}>Turn On Location</button>
        <button className="ghost" onClick={() => void loadLocations()}>Refresh History</button>
        <span className="spacer" />
        <span className="small dim">{locations.length} locations</span>
      </div>
      <div className="location-layout">
        <div className="locations-list">
          {!locations.length ? <div className="small dim">No location history yet.</div> : null}
          {locations.map((l, idx) => (
            <div
              key={idx}
              className={`location-item${selected === l ? ' active' : ''}`}
              onClick={() => setSelected(l)}
            >
              <div><strong>{(l.source as string) || 'live'}</strong> <span className="small dim">{fmtDate(l.recordedAt as any)}</span></div>
              <div className="small">
                {Number(l.latitude).toFixed(6)}, {Number(l.longitude).toFixed(6)}
                {l.accuracy ? ` ±${Math.round(Number(l.accuracy))}m` : ''}
              </div>
              <div className="row" style={{ marginTop: 6 }}>
                <button className="ghost icon-btn" onClick={(e) => { e.stopPropagation(); setSelected(l); }}>Show on map</button>
                {l.maps?.open ? (
                  <a className="ghost icon-btn" style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '4px 9px' }} href={l.maps.open} target="_blank" rel="noopener noreferrer">OpenStreetMap</a>
                ) : null}
              </div>
            </div>
          ))}
        </div>
        <div>
          {selected?.maps?.embed ? (
            <iframe key={selected.maps.embed} id="location-map" className="location-map" title="Device location map" src={selected.maps.embed} />
          ) : (
            <div className="empty">
              {selected ? 'This location has no map data.' : 'Select a location to view the map'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
