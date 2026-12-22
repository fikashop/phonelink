'use client';

import React, { useState } from 'react';
import { useConsole } from '@/lib/console';
import { api } from '@/lib/api';
import { csvEscape, deviceName, downloadText, fmtDate } from '@/lib/format';

export default function ReportsPage() {
  const { devices, isTopAdmin, toast } = useConsole();
  const [deviceId, setDeviceId] = useState('');
  const [busy, setBusy] = useState(false);

  const effectiveId = deviceId || devices[0]?.id || '';

  const fleetReport = () => {
    const rows = [
      ['id', 'name', 'model', 'android', 'online', 'ip', 'battery_pct', 'charging', 'last_seen', 'paired_at', 'owner'],
      ...devices.map((d) => [
        d.id, deviceName(d), [d.brand, d.model].filter(Boolean).join(' '), d.osVersion ?? '',
        d.isOnline, d.ip ?? '', typeof d.battery?.level === 'number' ? d.battery.level : '',
        d.battery?.charging ?? '', d.lastSeenAt ? fmtDate(d.lastSeenAt as any) : '',
        d.pairedAt ? fmtDate(d.pairedAt as any) : '', d.adminEmail ?? '',
      ]),
    ];
    downloadText('phonelink-fleet-report.csv', rows.map((r) => r.map(csvEscape).join(',')).join('\n'));
    toast('Fleet report downloaded', 'ok');
  };

  const deviceReport = async (kind: 'logs' | 'locations') => {
    if (!effectiveId) { toast('Select a device', 'error'); return; }
    setBusy(true);
    try {
      if (kind === 'logs') {
        const res: any = await api(`/api/devices/${encodeURIComponent(effectiveId)}/logs?limit=500`);
        const rows = [
          ['created_at', 'command', 'ok', 'actor', 'detail', 'error'],
          ...(res.logs || []).map((l: any) => [
            l.createdAt ? fmtDate(l.createdAt) : '', l.cmd ?? '', l.ok ?? '',
            l.actorEmail ?? '', l.resultSummary ?? '', l.error ?? '',
          ]),
        ];
        downloadText(`phonelink-${effectiveId}-logs.csv`, rows.map((r) => r.map(csvEscape).join(',')).join('\n'));
      } else {
        const res: any = await api(`/api/devices/${encodeURIComponent(effectiveId)}/locations?limit=500`);
        const rows = [
          ['recorded_at', 'source', 'latitude', 'longitude', 'accuracy_m'],
          ...(res.locations || []).map((l: any) => [
            l.recordedAt ? fmtDate(l.recordedAt) : '', l.source ?? '', l.latitude ?? '', l.longitude ?? '', l.accuracy ?? '',
          ]),
        ];
        downloadText(`phonelink-${effectiveId}-locations.csv`, rows.map((r) => r.map(csvEscape).join(',')).join('\n'));
      }
      toast('Report downloaded', 'ok');
    } catch (e: any) {
      toast(`Report failed: ${e.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const auditReport = async () => {
    setBusy(true);
    try {
      const res: any = await api('/api/top-admin/audit?limit=500');
      const entries = res.audit || res.entries || [];
      const rows = [
        ['created_at', 'command', 'ok', 'actor', 'device', 'detail'],
        ...entries.map((e: any) => [
          e.createdAt ? fmtDate(e.createdAt) : '', e.cmd ?? '', e.ok ?? '',
          e.actorEmail ?? 'system', e.deviceAlias || e.deviceModel || e.deviceId || '',
          e.ok === false ? (e.error || 'failed') : (e.resultSummary || 'ok'),
        ]),
      ];
      downloadText('phonelink-audit-report.csv', rows.map((r) => r.map(csvEscape).join(',')).join('\n'));
      toast('Audit report downloaded', 'ok');
    } catch (e: any) {
      toast(`Audit report failed: ${e.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <h1 className="page-title">Reports &amp; Insights</h1>
      <p className="page-sub">Built-in reports generated from live fleet, device, location and audit data. Custom/scheduled reports are a Phase 3 backend item.</p>

      <div className="cards">
        <div className="card">
          <h3>Fleet Report</h3>
          <p className="small dim">Every device you can see: status, battery, network, last seen, owner.</p>
          <button className="primary" onClick={fleetReport}>Download CSV</button>
        </div>

        <div className="card">
          <h3>Device Reports</h3>
          <div className="field">
            <label htmlFor="report-device">Device</label>
            <select id="report-device" value={effectiveId} onChange={(e) => setDeviceId(e.target.value)}>
              {!devices.length ? <option value="">No devices</option> : null}
              {devices.map((d) => <option key={d.id} value={d.id}>{deviceName(d)}</option>)}
            </select>
          </div>
          <div className="row">
            <button className="ghost" disabled={busy} onClick={() => void deviceReport('logs')}>Command Logs CSV</button>
            <button className="ghost" disabled={busy} onClick={() => void deviceReport('locations')}>Location History CSV</button>
          </div>
        </div>

        {isTopAdmin ? (
          <div className="card">
            <h3>Global Audit Report</h3>
            <p className="small dim">All recorded commands across every administrator and device on this server.</p>
            <button className="ghost" disabled={busy} onClick={() => void auditReport()}>Download Audit CSV</button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
